import type { Metadata } from "next";

import { brand } from "@/config/brand";

import { RegisterPage } from "../register-page";

export const metadata: Metadata = {
  title: "Hire Staff: Register Your Business",
  description: `Register your business to book restoration workers, labourers, cleaners and removalist offsiders in ${brand.area} by the shift. It's free to join.`,
};

export default function RegisterBusinessPage() {
  return (
    <RegisterPage
      kind="business"
      copy={{
        eyebrow: "For businesses",
        title: "Create your business account",
        description: `Book checked workers in ${brand.area} for restoration, building sites, cleaning and removals. It's free to join, and you can set up your first shift while we check your business.`,
        switchText: "Looking for work?",
        switchLink: { href: "/register/worker", label: "Sign up as a worker" },
        benefitsTitle: "What you get",
        benefits: [
          {
            title: "Workers we've checked",
            text: "We check every worker's ID and right to work before their first shift, and every ticket your job asks for.",
          },
          {
            title: "A cost estimate first",
            text: "See your estimated cost, GST included, before you post. No joining, monthly or placement fees.",
          },
          {
            title: "Your choice of workers",
            text: "Choose who comes, offer your favourites the work first, and block anyone you'd rather not have back.",
          },
        ],
      }}
    />
  );
}
