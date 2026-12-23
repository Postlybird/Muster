import type { StaticImageData } from "next/image";

import labourer from "@/images/labourer-pouring-bucket.jpg";
import removalists from "@/images/removalists-carrying-sofa.jpg";
import restoration from "@/images/restoration-workers-checking-wall.jpg";
import cleaner from "@/images/window-cleaner-squeegee.jpg";

import { brand } from "./brand";

/**
 * What each industry's page says to people and to search engines (owner,
 * 23/12/2026). Its summary, description and work types come from the
 * database, where admins change them. What the website calls it, its titles
 * and its questions are here, so renaming one of these industries in Admin
 * changes only the app. Keep it to what the app and our team really do,
 * with no promises about speed. When the warehouse work types get their
 * rates, widen that page's words.
 */
export type IndustryPage = {
  /** What the website calls it, on its card and in links. */
  link: string;
  /** The browser's and Google's title, before the site's name. */
  title: string;
  /** The page's main heading. */
  heading: string;
  /** Google's description: what we supply, then how. */
  what: string;
  how: string;
  photo?: { image: StaticImageData; alt: string };
  /** The jobs its workers help with, when that needs explaining. */
  jobs?: { heading: string; items: { title: string; text: string }[] };
  questions?: {
    heading: string;
    items: { question: string; answer: string }[];
  };
};

const PAGES: Record<string, IndustryPage> = {
  restoration: {
    link: "Emergency response and restoration",
    title: `Restoration Labour Hire ${brand.area}: Water, Fire, Storm`,
    heading: `Emergency response and restoration labour hire in ${brand.area}`,
    what: `Restoration labourers and technicians for emergency response in ${brand.area}: water, fire, storm and mould damage.`,
    how: "We employ them; you run the job.",
    photo: {
      image: restoration,
      alt: "Two workers in hard hats and hi-vis vests checking a wall cut back to its timber frame",
    },
    jobs: {
      heading: "Restoration labour for water, fire, storm and mould damage",
      items: [
        {
          title: "Water and flood damage",
          text: "Labourers strip out wet materials. Technicians set up the drying and take moisture readings.",
        },
        {
          title: "Fire and smoke damage",
          text: "Labourers clear debris and pack out contents. Technicians clean soot and smoke residue.",
        },
        {
          title: "Storm damage",
          text: "Labourers clear debris, strip out soaked materials and move equipment. Technicians set up the drying.",
        },
        {
          title: "Mould",
          text: "Technicians do the mould clean-up, working to your remediation plan and site controls.",
        },
      ],
    },
    questions: {
      heading: "Questions about restoration labour hire",
      items: [
        {
          question: "Do you do the restoration work yourselves?",
          answer:
            "No. We're for restoration companies, insurance builders and facility managers who need extra hands. You run the job and direct the work on site. We supply the workers, employ them, and pay their wages, super and tax. If nobody on your side can assess the damage and plan the clean-up, call a restoration company first.",
        },
        {
          question: "Do I need a labourer or a technician?",
          answer:
            "Book a labourer for strip-outs, pack-outs, moving equipment and clearing debris. Book a technician for drying, moisture readings, and fire and mould clean-ups. Technicians don't all hold IICRC tickets, so ask for the ones your job needs. Need both? Post a job for each.",
        },
        {
          question:
            "Can I ask for IICRC tickets, a White Card or a police check?",
          answer:
            "Yes. Choose what the job needs when you post: IICRC tickets for water damage (WRT), structural drying (ASD), mould (AMRT), fire and smoke (FSRT) or odour control (OCT), a White Card if the site needs one, or a police check for work in people's homes. Only workers who hold what you ask for, checked by our team, can take the shift.",
        },
        {
          question: "How do workers find out about the hazards?",
          answer:
            "You list them when you post, such as Category 3 water, mould or smoke residue, with the controls in place, the protective gear needed and who supplies it. Workers see them before they accept.",
        },
        {
          question: "What's the shortest shift I can book?",
          answer:
            "There's a four-hour minimum for each worker. If the job takes less, you're charged for four hours and the worker is paid for four.",
        },
        {
          question: "My own home is damaged. Can you help?",
          answer:
            "Not directly: we supply workers to businesses. Call your insurer or a restoration company. If a life is at risk, call 000. For help in a flood or storm, call the NSW SES on 132\u00a0500.",
        },
      ],
    },
  },
  construction: {
    link: "General labourers",
    title: `Labourers for Hire ${brand.area} | Construction Labour Hire`,
    heading: `Labourers for hire in ${brand.area}`,
    what: `Construction labour hire in ${brand.area}: general labourers for building sites, fit-outs and clean-ups, booked by the shift.`,
    how: "We check, employ and pay them.",
    photo: {
      image: labourer,
      alt: "A labourer in a hard hat and hi-vis vest emptying a bucket on a building site",
    },
    questions: {
      heading: "Questions about hiring labourers",
      items: [
        {
          question: "Do your labourers hold a White Card?",
          answer:
            "Ask for one and they will. It's already ticked when you post a labouring job. Leave it ticked, and only labourers whose card we've checked can take the shift.",
        },
        {
          question: "Who supplies the safety gear?",
          answer:
            "You choose when you post: you supply it, workers bring their own, or some of each.",
        },
        {
          question: "Can a labourer drive or use machinery?",
          answer:
            "Only if you ask for it when you post, and they hold the licence or ticket it needs. Your insurance has to cover them while they do.",
        },
      ],
    },
  },
  cleaning: {
    link: "Commercial and builders cleaners",
    title: `Commercial & Builders Cleaners for Hire ${brand.area}`,
    heading: `Commercial and builders cleaners for hire in ${brand.area}`,
    what: `Commercial cleaners and builders cleaners for ${brand.area} offices, venues and sites, booked by the shift.`,
    how: "We check, employ and pay them.",
    photo: {
      image: cleaner,
      alt: "A cleaner drawing a squeegee across a wet window",
    },
    questions: {
      heading: "Questions about hiring cleaners",
      items: [
        {
          question: "Do I need a commercial cleaner or a builders cleaner?",
          answer:
            "Builders cleaners get new and renovated buildings ready to hand over: dust, paint and debris. Commercial cleaners are for offices, venues and other commercial sites, including cleans after restoration work.",
        },
        {
          question: "Who do I book after a flood or fire?",
          answer:
            "Restoration workers for the strip-out, drying, soot and mould, then commercial cleaners for the final clean.",
        },
        {
          question: "Can I ask for a police check?",
          answer:
            "Yes. Tick it when you post, and only cleaners with a current check we've seen can take the shift. If you'd like us to arrange one, we charge what it costs us, and tell you first.",
        },
      ],
    },
  },
  warehousing_logistics: {
    link: "Removalist offsiders",
    title: `Removalist Offsiders for Hire in ${brand.area}`,
    heading: `Removalist offsiders for hire in ${brand.area}`,
    what: `Removalist offsiders for ${brand.area} moves: lifting, carrying and loading, booked by the shift.`,
    how: "We check, employ and pay them.",
    photo: {
      image: removalists,
      alt: "Two removalists carrying a blue sofa through an empty room",
    },
    questions: {
      heading: "Questions about hiring offsiders",
      items: [
        {
          question: "Do offsiders bring a truck?",
          answer:
            "No. You bring the truck and the removalist. Offsiders lift, carry and load alongside them.",
        },
        {
          question: "Can I book one offsider for a few hours?",
          answer:
            "Yes. There's a four-hour minimum: if the move takes less, you're charged for four hours and the offsider is paid for four.",
        },
        {
          question: "I'm moving house. Can I book an offsider?",
          answer:
            "Not directly: we supply workers to businesses, so call a removalist for your own move.",
        },
      ],
    },
  },
};

/** An industry's page, or a plain one for an industry an admin adds. */
export function industryPage(industry: {
  code: string;
  name: string;
  summary: string;
}): IndustryPage {
  return (
    PAGES[industry.code] ?? {
      link: industry.name,
      title: `${industry.name} Labour Hire ${brand.area}`,
      heading: `${industry.name} labour hire in ${brand.area}`,
      what: industry.summary,
      how: "We check, employ and pay them.",
    }
  );
}
