/** Преизчисление на razpad.resurs: цели бройки, без измислена наличност. */

export type ComponentStock = {
  id: number;
  idgnm: number | null;
  pril: unknown;
  nal: unknown;
};

export class LkResursError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "LkResursError";
  }
}

export function planQuantity(vid: string | null, productPlan: unknown, spril: unknown): number {
  const plan = asFinite(productPlan);
  if (plan == null) {
    throw new LkResursError("Липсва pro_izd.pril.");
  }
  if (vid?.trim() === "I") return plan;
  const cumulative = asFinite(spril);
  if (cumulative == null) {
    throw new LkResursError("Липсва razpad.spril за детайл.");
  }
  return plan * cumulative;
}

export function extraWholeUnits(
  plan: number,
  generatedLk: unknown,
  components: ComponentStock[],
): number {
  const generated = asFinite(generatedLk) ?? 0;
  const remaining = wholeUnits(plan - generated);
  if (remaining === 0) return 0;
  if (components.length === 0) return remaining;

  let launchable = remaining;
  let used = 0;
  for (const component of components) {
    const perParent = asFinite(component.pril);
    if (perParent == null || perParent <= 0) continue;
    used += 1;
    if (component.idgnm == null) {
      throw new LkResursError(`Компонент ${component.id} няма idgnm, наличността не може да се прочете.`);
    }
    const stock = asFinite(component.nal);
    if (stock == null) {
      throw new LkResursError(`dbo.f_nal не върна наличност за компонент ${component.id}.`);
    }
    const fromStock = wholeUnits(Math.max(0, stock) / perParent);
    if (fromStock < launchable) launchable = fromStock;
  }
  if (used === 0) return remaining;
  return launchable;
}

export function formatLkCell(generated: string, resurs: string): string {
  if (!resurs) return generated;
  return `${generated || "0"} + ${resurs}`;
}

export type ComponentBreakdown = {
  id: number;
  idgnm: number | null;
  pril: number | null;
  nal: number | null;
  units: number | null;
  skipped: boolean;
};

export type LkBreakdown = {
  plan: number | null;
  generated: number;
  remainder: number | null;
  components: ComponentBreakdown[];
};

/** Само за показване. Не записва и не спира, ако един компонент не се чете. */
export function lkBreakdown(
  plan: number | null,
  generatedLk: unknown,
  components: ComponentStock[],
): LkBreakdown {
  const generated = asFinite(generatedLk) ?? 0;
  const remainder = plan == null ? null : Math.max(0, plan - generated);
  return {
    plan,
    generated,
    remainder,
    components: components.map((component) => {
      const pril = asFinite(component.pril);
      const nal = asFinite(component.nal);
      const skipped = pril == null || pril <= 0;
      const units = skipped || nal == null ? null : wholeUnits(Math.max(0, nal) / pril);
      return {
        id: component.id,
        idgnm: component.idgnm,
        pril,
        nal,
        units,
        skipped,
      };
    }),
  };
}

function wholeUnits(value: number): number {
  if (!Number.isFinite(value) || value <= 0) return 0;
  return Math.floor(value + 1e-9);
}

function asFinite(value: unknown): number | null {
  if (value == null || value === "") return null;
  const number = typeof value === "number" ? value : Number(value);
  return Number.isFinite(number) ? number : null;
}
