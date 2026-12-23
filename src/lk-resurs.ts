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
  for (const component of components) {
    if (component.idgnm == null) {
      throw new LkResursError(`Компонент ${component.id} няма idgnm, наличността не може да се прочете.`);
    }
    const perParent = asFinite(component.pril);
    if (perParent == null || perParent <= 0) {
      throw new LkResursError(`Компонент ${component.id} няма положително razpad.pril.`);
    }
    const stock = asFinite(component.nal);
    if (stock == null) {
      throw new LkResursError(`dbo.f_nal не върна наличност за компонент ${component.id}.`);
    }
    const fromStock = wholeUnits(Math.max(0, stock) / perParent);
    if (fromStock < launchable) launchable = fromStock;
  }
  return launchable;
}

export function formatLkCell(generated: string, resurs: string): string {
  if (!resurs) return generated;
  return `${generated || "0"} + ${resurs}`;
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
