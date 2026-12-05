import { PLAN_PRICE, type PaidPlan } from "@/lib/plan";

/**
 * A plan's monthly price. Founding: the regular price struck through (muted) beside the founding
 * price, plus the live spots line when given. Otherwise just the regular price.
 */
export function PlanPrice({
  plan,
  founding,
  spots,
  large = false,
}: {
  plan: PaidPlan;
  founding: boolean;
  spots?: { left: number; limit: number } | null;
  large?: boolean;
}) {
  const { regular, founding: low } = PLAN_PRICE[plan];
  const big = large ? "font-serif text-4xl" : "font-serif text-2xl";
  if (!founding) {
    return (
      <p data-testid={`price-${plan}`}>
        <span className={big}>${regular}</span> <span className="text-sm text-stone">/mo flat</span>
      </p>
    );
  }
  return (
    <p data-testid={`price-${plan}`}>
      <s className="text-lg text-stone">${regular}</s> <span className={big}>${low}</span> <span className="text-sm text-stone">/mo</span>
      <span className="mt-1 block text-sm text-ember">
        founding price{spots ? `, ${spots.left} of ${spots.limit} spots left` : ", locked while you stay subscribed"}
      </span>
    </p>
  );
}
