import { describe, expect, it } from "vitest";

import { NOTIFICATION_CATEGORIES } from "@/config/notifications";

import {
  channelsFor,
  fillTemplate,
  quietUntil,
  readPrefs,
  renderMessage,
  retryAt,
  templateProblems,
} from "./notifications";

const SYDNEY = "Australia/Sydney";

describe("filling in templates", () => {
  it("puts in each value and tidies what empty ones leave", () => {
    expect(
      fillTemplate(
        "Hi {{name}}, {{ note }} see {{place}}.\n\n{{extra}}\n\nBye",
        {
          name: "Priya",
          note: "",
          place: "Blacktown",
          extra: "",
        },
      ),
    ).toBe("Hi Priya, see Blacktown.\n\nBye");
  });

  it("never fills in placeholders inside values", () => {
    expect(fillTemplate("{{a}}", { a: "{{b}}", b: "no" })).toBe("{{b}}");
  });

  it("finds placeholders a message can't fill, and broken ones", () => {
    expect(
      templateProblems("Hi {{name}} from {{shop}}", ["name", "link"]),
    ).toEqual(["{{shop}} isn't something this message can fill in"]);
    expect(templateProblems("Hi {{name", ["name"])).toEqual([
      "Each placeholder needs {{ and }} around its name",
    ]);
    expect(templateProblems("Hi {{name}}", ["name"])).toEqual([]);
  });

  // Codex pre-pilot re-check: a placeholder broken over lines would slip
  // past the sentences left off phone screens, so it isn't one.
  it("takes a placeholder only on one line", () => {
    expect(templateProblems("Go to {{\naddress\n}}.", ["address"])).toEqual([
      "Each placeholder needs {{ and }} around its name",
    ]);
    expect(fillTemplate("Go to {{\naddress}}.", { address: "1 Main St" })).toBe(
      "Go to {{\naddress}}.",
    );
  });

  it("refuses what stays off phone screens where phones show it", () => {
    expect(
      templateProblems(
        "Hours: {{note}} at {{site}}",
        ["note", "site"],
        ["note"],
      ),
    ).toEqual(["{{note}} stays off phone screens, so it can't go here"]);
  });
});

describe("messages", () => {
  const template = {
    title: "You're booked",
    body: "You're booked: {{work}} in {{suburb}}. See the address: {{link}}",
  };

  it("show the link in texts and emails, and leave its sentence out in the app", () => {
    expect(
      renderMessage(
        template,
        { work: "Commercial cleaner", suburb: "Blacktown" },
        "https://example.com/worker/shifts/1",
      ),
    ).toEqual({
      title: "You're booked",
      text: "You're booked: Commercial cleaner in Blacktown. See the address: https://example.com/worker/shifts/1",
      short: "You're booked: Commercial cleaner in Blacktown.",
    });
  });

  it("keep a quoted sentence before the link", () => {
    expect(
      renderMessage(
        {
          title: "Hours changed",
          body: "They set your hours. {{note}} If that's not right, query them: {{link}}",
        },
        { note: '"You left early."' },
        "https://example.com/t/1",
      ).short,
    ).toBe('They set your hours. "You left early."');
  });

  // Codex re-check: a shared or locked phone mustn't show where a shift is
  // or who to call, whatever wording an admin gives the reminder.
  it("leave sentences with a private value out of the app and push notifications", () => {
    const reminder = {
      title: "Upcoming shift",
      body: "Reminder: {{work}} for {{business}} {{when}}. Go to {{address}}. {{report_to}} Details: {{link}}",
    };
    const values = {
      work: "Commercial cleaner",
      business: "Westside Pty. Ltd.",
      when: "on Wed 4 Nov from 7:00 am",
      address: "12 Main St, Blacktown",
      report_to: "Report to Sam Lee on 0491 570 006.",
    };
    const message = renderMessage(
      reminder,
      values,
      "https://example.com/worker/shifts/1",
      { privateValues: ["address", "report_to"] },
    );
    expect(message.short).toBe(
      "Reminder: Commercial cleaner for Westside Pty. Ltd. on Wed 4 Nov from 7:00 am.",
    );
    expect(message.text).toBe(
      "Reminder: Commercial cleaner for Westside Pty. Ltd. on Wed 4 Nov from 7:00 am. Go to 12 Main St, Blacktown. Report to Sam Lee on 0491 570 006. Details: https://example.com/worker/shifts/1",
    );
    // An address in the middle of a sentence takes the sentence with it.
    expect(
      renderMessage(
        {
          title: "Upcoming shift",
          body: "See you at {{address}} {{when}}!\nThanks.",
        },
        values,
        "",
        { privateValues: ["address"] },
      ).short,
    ).toBe("Thanks.");
  });

  // Codex pre-pilot re-check: what a business or our team wrote could say
  // anything, so phones show the rest of the message without it.
  it("leave what someone wrote out of the app, push notifications and headings", () => {
    const message = renderMessage(
      {
        title: "Hours for {{note}} {{address}}",
        body: "Acme set your hours for {{day}}. {{note}} If that's not right, query them: {{link}}",
      },
      {
        day: "Wed 4 Nov",
        note: '"You left at 2:30. Call 0491 570 006."',
        address: "12 Main St",
      },
      "https://example.com/t/1",
      { privateValues: ["address"], freeText: ["note"] },
    );
    expect(message).toEqual({
      title: "Hours for",
      text: 'Acme set your hours for Wed 4 Nov. "You left at 2:30. Call 0491 570 006." If that\'s not right, query them: https://example.com/t/1',
      short: "Acme set your hours for Wed 4 Nov.",
    });
  });

  it("keep what follows a link in the middle", () => {
    expect(
      renderMessage(
        {
          title: "Ready",
          body: "Post work now: {{link}}\n\nWe invoice weekly.",
        },
        {},
        "https://example.com/post",
      ).short,
    ).toBe("We invoice weekly.");
  });
});

describe("where messages go", () => {
  const worker = {
    audience: "worker" as const,
    hasPush: false,
    canText: true,
    hasEmail: true,
  };
  const reminders = NOTIFICATION_CATEGORIES.reminders;
  const urgent = NOTIFICATION_CATEGORIES.urgent_work;

  it("emails workers who haven't turned notifications on, and pushes to those who have", () => {
    expect(channelsFor(worker, "reminders", reminders, {})).toEqual(["email"]);
    expect(
      channelsFor({ ...worker, hasPush: true }, "reminders", reminders, {}),
    ).toEqual(["push"]);
  });

  it("texts only urgent call-outs, as well (owner, 16/11/2026)", () => {
    expect(
      channelsFor({ ...worker, hasPush: true }, "urgent_work", urgent, {}),
    ).toEqual(["push", "sms"]);
    expect(channelsFor(worker, "urgent_work", urgent, {})).toEqual([
      "email",
      "sms",
    ]);
  });

  it("sends no texts while they're off, or without a mobile", () => {
    expect(
      channelsFor({ ...worker, canText: false }, "urgent_work", urgent, {}),
    ).toEqual(["email"]);
  });

  it("emails businesses and our team", () => {
    expect(
      channelsFor(
        { ...worker, audience: "business" },
        "timesheets",
        NOTIFICATION_CATEGORIES.timesheets,
        {},
      ),
    ).toEqual(["email"]);
  });

  it("keeps what someone turned off in the app, unless it's critical", () => {
    const prefs = readPrefs({ reminders: false, account: false, junk: "x" });
    expect(prefs).toEqual({ reminders: false, account: false });
    expect(channelsFor(worker, "reminders", reminders, prefs)).toEqual([]);
    expect(
      channelsFor(worker, "account", NOTIFICATION_CATEGORIES.account, prefs),
    ).toEqual(["email"]);
  });
});

describe("quiet hours", () => {
  const quiet = { start: "21:00", end: "06:00" };

  it("hold messages overnight until they end", () => {
    // 10:30 pm and 1:30 am in Sydney (daylight saving: UTC+11).
    expect(quietUntil(new Date("2026-11-04T11:30:00Z"), quiet, SYDNEY)).toEqual(
      new Date("2026-11-04T19:00:00Z"),
    );
    expect(quietUntil(new Date("2026-11-04T14:30:00Z"), quiet, SYDNEY)).toEqual(
      new Date("2026-11-04T19:00:00Z"),
    );
  });

  it("let messages go during the day, or when there are none", () => {
    expect(quietUntil(new Date("2026-11-04T23:00:00Z"), quiet, SYDNEY)).toBe(
      null,
    );
    expect(
      quietUntil(
        new Date("2026-11-04T14:30:00Z"),
        { start: "00:00", end: "00:00" },
        SYDNEY,
      ),
    ).toBe(null);
  });
});

describe("trying a message again (Audit 04)", () => {
  const made = "2026-12-16T00:00:00Z";
  const at = (minutes: number) => new Date(Date.parse(made) + minutes * 60_000);
  const message = (template: string, attempts: number) => ({
    template,
    attempts,
    created_at: made,
  });

  it("waits longer each time: 1, 5, 15, then every 60 minutes", () => {
    expect(retryAt(message("activated", 1), at(0))).toEqual(at(1));
    expect(retryAt(message("activated", 2), at(1))).toEqual(at(6));
    expect(retryAt(message("activated", 3), at(6))).toEqual(at(21));
    expect(retryAt(message("activated", 4), at(21))).toEqual(at(81));
    expect(retryAt(message("activated", 9), at(81))).toEqual(at(141));
  });

  it("stops once it's too late to matter: half an hour for a call-out offer, a day for the rest", () => {
    expect(retryAt(message("urgent_offer", 3), at(6))).toEqual(at(21));
    expect(retryAt(message("urgent_offer", 4), at(21))).toBeNull();
    expect(retryAt(message("activated", 9), at(22 * 60 + 59))).toEqual(
      at(23 * 60 + 59),
    );
    expect(retryAt(message("activated", 9), at(23 * 60 + 30))).toBeNull();
  });
});
