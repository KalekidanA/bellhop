"use client";

import Link from "next/link";
import { useActionState, useEffect, useState } from "react";
import { Field, FormMessage, SubmitButton } from "@/components/ui";
import { PREF_NOTIFY, PREF_SOUND, playChime } from "@/components/realtime";
import { addAlertChannel, deleteAlertChannel, rotateWebhookSecret, testAlertChannel, type AlertFormState } from "./actions";

type Channel = { id: string; kind: "EMAIL" | "WEBHOOK" | "SLACK"; target: string; onEscalation: boolean; onLowConfidence: boolean; onOfflineMessage: boolean };

const KIND_LABEL = { EMAIL: "Email", WEBHOOK: "Webhook", SLACK: "Slack" } as const;

function Secret({ state }: { state: AlertFormState }) {
  if (!state?.secret) return null;
  return (
    <p className="rounded-md border border-line bg-paper px-3 py-2 text-xs">
      Signing secret: <code className="select-all break-all font-mono">{state.secret}</code>
    </p>
  );
}

function ChannelRow({ c, manage }: { c: Channel; manage: boolean }) {
  const [test, testAction] = useActionState(testAlertChannel, undefined);
  const [rotated, rotateAction] = useActionState(rotateWebhookSecret, undefined);
  const on = [c.onEscalation && "escalations", c.onLowConfidence && "low confidence", c.onOfflineMessage && "offline"].filter(Boolean).join(", ");
  return (
    <li className="space-y-2 border-b border-line py-3 last:border-0">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <span className="rounded-full border border-line px-2 py-0.5 text-xs">{KIND_LABEL[c.kind]}</span>
        <span className="min-w-0 flex-1 truncate">{c.target}</span>
        {manage && (
          <span className="flex gap-3 text-xs">
            <form action={testAction}>
              <input type="hidden" name="id" value={c.id} />
              <button className="underline underline-offset-2">Send test</button>
            </form>
            {c.kind === "WEBHOOK" && (
              <form action={rotateAction}>
                <input type="hidden" name="id" value={c.id} />
                <button className="underline underline-offset-2">New secret</button>
              </form>
            )}
            <form action={deleteAlertChannel}>
              <input type="hidden" name="id" value={c.id} />
              <button className="text-ember underline underline-offset-2">Remove</button>
            </form>
          </span>
        )}
      </div>
      <p className="text-xs text-stone">On: {on || "nothing"}</p>
      <FormMessage state={test ?? rotated} />
      <Secret state={rotated} />
    </li>
  );
}

export function AlertChannels({ channels, manage, slackAllowed }: { channels: Channel[]; manage: boolean; slackAllowed: boolean }) {
  const [state, action] = useActionState(addAlertChannel, undefined);
  const [kind, setKind] = useState<Channel["kind"]>("EMAIL");
  return (
    <div className="space-y-4">
      {channels.length ? (
        <ul>{channels.map((c) => <ChannelRow key={c.id} c={c} manage={manage} />)}</ul>
      ) : (
        <p className="text-sm text-stone">No channels yet, so alerts go to the workspace owner by email.</p>
      )}
      {manage && (
        <form action={action} className="space-y-3 border-t border-line pt-4">
          <FormMessage state={state} />
          <Secret state={state} />
          <label className="block space-y-1.5">
            <span className="text-sm font-medium">Channel</span>
            <select
              name="kind"
              value={kind}
              onChange={(e) => setKind(e.target.value as Channel["kind"])}
              className="w-full rounded-md border border-line bg-card px-3 py-2 text-sm"
            >
              <option value="EMAIL">Email</option>
              <option value="WEBHOOK">Webhook (signed)</option>
              <option value="SLACK" disabled={!slackAllowed}>
                Slack{slackAllowed ? "" : " (Pro)"}
              </option>
            </select>
            {!slackAllowed && (
              <span className="block text-xs text-stone">
                Slack alerts are part of Pro.{" "}
                <Link href="/billing?plan=PRO#plans" className="font-medium text-ember hover:underline">
                  Upgrade
                </Link>
              </span>
            )}
          </label>
          <Field
            label={kind === "EMAIL" ? "Email address" : kind === "SLACK" ? "Slack incoming webhook URL" : "Webhook URL"}
            name="target"
            type={kind === "EMAIL" ? "email" : "url"}
            required
            hint={kind === "WEBHOOK" ? "We POST JSON signed with HMAC-SHA256 in the Ostel-Signature header." : undefined}
          />
          <fieldset className="flex flex-wrap gap-4 text-sm">
            <legend className="mb-1.5 text-sm font-medium">Send on</legend>
            {[
              ["onEscalation", "Escalations"],
              ["onLowConfidence", "Low-confidence answers"],
              ["onOfflineMessage", "Messages while offline"],
            ].map(([name, label]) => (
              <label key={name} className="flex items-center gap-2">
                <input type="checkbox" name={name} defaultChecked className="accent-ember" />
                {label}
              </label>
            ))}
          </fieldset>
          <SubmitButton variant="ghost">Add channel</SubmitButton>
        </form>
      )}
    </div>
  );
}

function readPref(key: string) {
  try {
    return localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
}

function writePref(key: string, on: boolean) {
  try {
    localStorage.setItem(key, on ? "on" : "off");
  } catch {}
}

export function NotificationSettings() {
  const [permission, setPermission] = useState<NotificationPermission | "unsupported">("default");
  const [notify, setNotify] = useState(true);
  const [sound, setSound] = useState(true);
  useEffect(() => {
    // Browser-only state, read once after mount.
    /* eslint-disable react-hooks/set-state-in-effect */
    setPermission(typeof Notification === "undefined" ? "unsupported" : Notification.permission);
    setNotify(readPref(PREF_NOTIFY));
    setSound(readPref(PREF_SOUND));
    /* eslint-enable react-hooks/set-state-in-effect */
  }, []);

  return (
    <div className="space-y-3 text-sm">
      <p className="text-stone">This browser only. Alerts fire when a chat needs a human or a visitor writes, while this dashboard is open in a tab.</p>
      {permission === "unsupported" ? (
        <p>This browser doesn&apos;t support notifications.</p>
      ) : permission === "granted" ? (
        <p className="text-moss">Browser notifications are allowed.</p>
      ) : permission === "denied" ? (
        <p>Notifications are blocked. Allow them in your browser&apos;s site settings.</p>
      ) : (
        <button
          type="button"
          onClick={() => void Notification.requestPermission().then(setPermission)}
          className="rounded-md bg-ember px-4 py-2 font-medium text-white hover:bg-ember-dark"
        >
          Enable browser notifications
        </button>
      )}
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={notify}
          onChange={(e) => {
            setNotify(e.target.checked);
            writePref(PREF_NOTIFY, e.target.checked);
          }}
          className="accent-ember"
        />
        Show notifications
      </label>
      <label className="flex items-center gap-2">
        <input
          type="checkbox"
          checked={sound}
          onChange={(e) => {
            setSound(e.target.checked);
            writePref(PREF_SOUND, e.target.checked);
          }}
          className="accent-ember"
        />
        Play a soft sound
      </label>
      <button type="button" onClick={playChime} className="text-xs underline underline-offset-2">
        Play test sound
      </button>
    </div>
  );
}
