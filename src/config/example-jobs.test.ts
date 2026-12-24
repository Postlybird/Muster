import { describe, expect, it } from "vitest";

import type { PublicIndustry } from "@/server/industries";

import { exampleShifts, labourBoxes } from "./example-jobs";

const names: Record<string, string> = {
  restoration_labourer: "Restoration labourer",
  restoration_technician: "Restoration technician",
  general_labourer: "General labourer",
  commercial_cleaner: "Commercial cleaner",
  builders_cleaner: "Builders cleaner",
  pick_packer: "Pick-packer",
  removalist_offsider: "Removalist offsider",
};

/** The industries as the website reads them, with only this work bookable. */
function industries(bookable: (code: string) => boolean): PublicIndustry[] {
  return (
    [
      [
        "restoration",
        "Emergency response and restoration",
        ["restoration_labourer", "restoration_technician"],
      ],
      ["construction", "Construction and labouring", ["general_labourer"]],
      ["cleaning", "Cleaning", ["commercial_cleaner", "builders_cleaner"]],
      [
        "warehousing_logistics",
        "Warehousing and logistics",
        ["pick_packer", "removalist_offsider"],
      ],
    ] as const
  ).map(([code, name, workTypes]) => ({
    code,
    name,
    summary: `About ${name}.`,
    icon: "briefcase",
    workTypes: workTypes.map((workType) => ({
      code: workType,
      name: names[workType]!,
      bookable: bookable(workType),
    })),
  }));
}

const today = (code: string) => code !== "pick_packer";

describe("labourBoxes", () => {
  it("makes a box for each industry, in order, with an example of its work", () => {
    const boxes = labourBoxes(industries(today));
    expect(boxes.map(({ label, job }) => [label, job.title])).toEqual([
      [
        "Emergency response & restoration",
        "Restoration labourer at Granville office",
      ],
      ["Building sites", "General labourer at Penrith townhouses"],
      ["Cleaning", "Commercial cleaner at Parramatta offices"],
      ["Removals", "Removalist offsider at Chatswood apartments"],
    ]);
    expect(boxes[2]).toMatchObject({
      icon: "briefcase",
      summary: "About Cleaning.",
      workTypes: ["Commercial cleaner", "Builders cleaner"],
    });
    expect(boxes[3]).toMatchObject({ icon: "truck" });
  });

  it("only shows work people can book", () => {
    const boxes = labourBoxes(
      industries(
        (code) => code === "restoration_technician" || code === "pick_packer",
      ),
    );
    expect(boxes.map(({ code }) => code)).toEqual([
      "restoration",
      "warehousing_logistics",
    ]);
    expect(boxes[0]).toMatchObject({
      workTypes: ["Restoration technician"],
      job: { title: "Restoration technician at Granville office" },
    });
    expect(labourBoxes(industries(() => false))).toEqual([]);
  });

  it("uses an industry's own name once our words for it stop being right", () => {
    // "Removals", once warehouse work can be booked too.
    expect(labourBoxes(industries(() => true)).at(-1)).toMatchObject({
      label: "Warehousing and logistics",
      icon: "briefcase",
      workTypes: ["Pick-packer", "Removalist offsider"],
      job: { title: "Pick-packer at your site" },
    });
  });
});

describe("exampleShifts", () => {
  it("counts shifts of work people can book", () => {
    expect(exampleShifts(industries(today))).toEqual([
      { workType: "Restoration labourer", shifts: 28 },
      { workType: "General labourer", shifts: 18 },
    ]);
    expect(
      exampleShifts(industries((code) => !code.startsWith("restoration"))),
    ).toEqual([
      { workType: "General labourer", shifts: 28 },
      { workType: "Builders cleaner", shifts: 18 },
    ]);
    expect(exampleShifts(industries(() => false))).toEqual([]);
  });
});
