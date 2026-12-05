import type { Metadata } from "next";
import { requireUser } from "@/lib/auth";
import { CreateWorkspaceForm } from "./form";

export const metadata: Metadata = { title: "Create a workspace" };

export default async function OnboardingWorkspace() {
  await requireUser();
  return <CreateWorkspaceForm />;
}
