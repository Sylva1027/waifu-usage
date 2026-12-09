const units = ["", "K", "M", "B", "T"];

export function compactCurrency(amount, currency) {
  if (!Number.isFinite(amount)) return "—";
  let index = 0;
  while (Math.abs(amount) >= 1000 && index < units.length - 1) {
    amount /= 1000;
    index++;
  }
  if (Math.abs(Number(amount.toFixed(index ? 2 : 0))) >= 1000 && index < units.length - 1) {
    amount /= 1000;
    index++;
  }
  return `${currency === "CNY" ? "¥" : "$"}${amount.toFixed(index ? 2 : 0)}${units[index]}`;
}
