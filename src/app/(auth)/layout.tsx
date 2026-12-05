import Link from "next/link";
import { headers } from "next/headers";
import type { Metadata } from "next";
import { BrandLogo, brandStyle } from "@/components/logo";
import { customHostFor } from "@/lib/agency/custom-host";
import { BELLHOP_BRAND } from "@/lib/agency/brand";

async function hostBrand() {
  return (await customHostFor((await headers()).get("host")))?.brand ?? BELLHOP_BRAND;
}

export async function generateMetadata(): Promise<Metadata> {
  const brand = await hostBrand();
  return brand.whiteLabel ? { title: { default: brand.name, template: `%s · ${brand.name}` } } : {};
}

// On an agency's custom domain, clients see the agency's brand instead of ours.
export default async function AuthLayout({ children }: { children: React.ReactNode }) {
  const brand = await hostBrand();
  return (
    <main className="flex min-h-screen flex-col items-center px-4 py-12" style={brandStyle(brand)}>
      <Link href={brand.whiteLabel ? "/login" : "/"} className="mb-10">
        <BrandLogo brand={brand} />
      </Link>
      <div className="w-full max-w-sm rounded-xl border border-line bg-card p-6 sm:p-8">{children}</div>
    </main>
  );
}
