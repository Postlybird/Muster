import type { Metadata } from "next";

import { IndustryCards } from "@/components/industries/industry-cards";
import { Container } from "@/components/layout/container";
import { PageBand } from "@/components/layout/page-band";
import { brand } from "@/config/brand";
import { leadsWithRestoration, listIndustries } from "@/server/industries";

export const metadata: Metadata = {
  title: `Labour Hire ${brand.area} by Industry`,
  description: `The labour we supply in ${brand.area}: emergency response and restoration, construction, commercial and builders cleaning, and removals.`,
};

export default async function IndustriesPage() {
  const [industries, restoration] = await Promise.all([
    listIndustries(),
    leadsWithRestoration(),
  ]);
  return (
    <main className="flex-1 bg-card">
      <PageBand title={`Labour hire in ${brand.area}, by industry`}>
        {restoration
          ? "Emergency response and restoration is our speciality. We also supply"
          : "We supply"}{" "}
        labourers, cleaners and removalist offsiders. Choose an industry to see
        who you can book.
      </PageBand>
      <Container className="py-12 sm:py-16">
        <IndustryCards industries={industries} headingLevel="h2" />
      </Container>
    </main>
  );
}
