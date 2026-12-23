import { describe, expect, it } from "vitest";
import { pickLegacyAnnual } from "../service";
import { parseLegacyAnnualXbrl } from "../xbrl";

const ctx = (id: string, period: string) => `<xbrli:context id="${id}"><xbrli:entity/><xbrli:period>${period}</xbrli:period></xbrli:context>`;
const q4 = "<xbrli:startDate>2024-01-01</xbrli:startDate><xbrli:endDate>2024-03-31</xbrli:endDate>";
const fact = (tag: string, id: string, value: number) => `<in-bse-fin:${tag} contextRef="${id}" unitRef="INR" decimals="-7">${value}</in-bse-fin:${tag}>`;

describe("older NSE annual filings", () => {
  const xml =
    ctx("OneD", q4) + ctx("FourD", q4) + ctx("OneI", "<xbrli:instant>2024-03-31</xbrli:instant>") +
    fact("RevenueFromOperations", "OneD", 2_000_000_000) + fact("RevenueFromOperations", "FourD", 9_000_000_000) +
    fact("Assets", "OneI", 5_000_000_000) + fact("CashFlowsFromUsedInOperatingActivities", "OneD", 700_000_000);

  it("reads the full year, not the last quarter", () => {
    const [year, ...rest] = parseLegacyAnnualXbrl(xml, "2023-04-01", "2024-03-31")!.periods;
    expect(rest).toEqual([]);
    expect(year.pl.RevenueFromOperations).toBe(900);
    expect(year.bs?.Assets).toBe(500);
    expect(year.cf?.CashFlowsFromUsedInOperatingActivities).toBe(70);
  });

  it("reads a file that never declares its contexts", () => {
    const bare = fact("RevenueFromOperations", "OneD", 2_000_000_000) + fact("RevenueFromOperations", "FourD", 9_000_000_000);
    const [year] = parseLegacyAnnualXbrl(bare, "2019-04-01", "2020-03-31")!.periods;
    expect(year.pl.RevenueFromOperations).toBe(900);
    expect(year.bs).toBeNull();
  });

  it("keeps one consolidated filing for each year end", () => {
    const row = (consolidated: string, broadCastDate: string) => ({ toDate: "31-Mar-2024", consolidated, broadCastDate, xbrl: "a.xml" });
    const picked = pickLegacyAnnual([row("Non-Consolidated", "02-May-2024 10:00:00"), row("Consolidated", "01-May-2024 10:00:00")]);
    expect(picked.map((r) => r.consolidated)).toEqual(["Consolidated"]);
  });
});
