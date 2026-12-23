import type { Metadata } from "next";

import { brand } from "@/config/brand";
import { formatCents } from "@/lib/format";
import { lowestWeekdayPay } from "@/server/industries";

import { RegisterPage } from "../register-page";

export const metadata: Metadata = {
  title: `Casual Labouring & Cleaning Work ${brand.area}: Sign Up`,
  description: `Sign up for casual labouring, restoration, cleaning and removals shifts in ${brand.area}. We employ you and look after your pay, super and tax.`,
};

export default async function RegisterWorkerPage() {
  const payFrom = await lowestWeekdayPay();
  return (
    <RegisterPage
      kind="worker"
      copy={{
        eyebrow: "For workers",
        title: `Find casual work in ${brand.area}`,
        description: `Restoration, labouring, cleaning and removals shifts, paid weekly.${
          payFrom === null
            ? ""
            : ` From ${formatCents(payFrom)} an hour on weekdays, casual loading included, plus super.`
        } You're our employee, so no ABN.`,
        switchText: "Hiring staff?",
        switchLink: {
          href: "/register/business",
          label: "Sign up as a business",
        },
        benefitsTitle: "Work that fits your week",
        benefits: [
          {
            title: "Paid every week",
            text: "Wages and super every week, with more for weekends, public holidays, overtime and call-outs.",
          },
          {
            title: "Shifts you choose",
            text: "Only work you're qualified for, within the distance you pick, with the pay shown before you say yes.",
          },
          {
            title: "Get ready in your own time",
            text: "Add your ID, right to work and any tickets when it suits you. We check them, then you can start taking shifts. A working holiday or student visa is fine if it lets you work.",
          },
        ],
      }}
    />
  );
}
