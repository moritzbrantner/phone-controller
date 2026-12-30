import { validPlayer } from "./protocol.js";

export type Choices = {
  status: string;
  hint: string;
  items: { label: string; enabled: boolean }[];
};
export type Sheet = Choices & { type: "choices/1"; player: number; revision: number };

const isText = (value: unknown, limit: number) =>
  typeof value === "string" && value.length <= limit;

export function validSheet(value: unknown): value is Sheet {
  if (typeof value !== "object" || value === null) {
    return false;
  }
  const sheet = value as Partial<Record<keyof Sheet, unknown>>;
  return (
    sheet.type === "choices/1" &&
    validPlayer(sheet.player) &&
    Number.isSafeInteger(sheet.revision) &&
    Number(sheet.revision) > 0 &&
    isText(sheet.status, 100) &&
    isText(sheet.hint, 160) &&
    Array.isArray(sheet.items) &&
    sheet.items.length <= 100 &&
    sheet.items.every(
      (item: { label?: unknown; enabled?: unknown } | null | undefined) =>
        isText(item?.label, 50) && typeof item?.enabled === "boolean",
    )
  );
}

/**
 * One player's private choices. Each connection has its own revision counter, including across
 * redeals, and a tap resolves only against the choices that were shown on that phone.
 */
export function privateChoices(player: number, choose: (index: number) => void) {
  let revision = 0;
  let current: Sheet | undefined;
  return {
    publish({ status, hint, items }: Choices): Sheet {
      const sheet: Sheet = {
        type: "choices/1",
        player,
        revision: ++revision,
        status,
        hint,
        // Copy only the public fields. A game's card object may carry more than the label.
        items: items.map(({ label, enabled }) => ({ label, enabled })),
      };
      if (!validSheet(sheet)) {
        throw new Error("Invalid phone choices");
      }
      current = sheet;
      return sheet;
    },
    /** Returns whether the answer was used. Each revision accepts one. */
    accept(value: unknown) {
      if (!current || typeof value !== "object" || value === null) {
        return false;
      }
      const answer: { type?: unknown; revision?: unknown; index?: unknown } = value;
      if (
        answer.type !== "choose/1" ||
        answer.revision !== current.revision ||
        typeof answer.index !== "number" ||
        current.items[answer.index]?.enabled !== true
      ) {
        return false;
      }
      current = undefined;
      choose(answer.index);
      return true;
    },
  };
}
