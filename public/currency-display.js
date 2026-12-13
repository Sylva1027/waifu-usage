const units = ["", "K", "M", "B", "T"];

const tokenDigits = new Intl.NumberFormat("en-US", {
  useGrouping: false,
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

export function compactParts(value) {
  return formatParts(value, (amount) => tokenDigits.format(amount));
}

function formatParts(value, scaledDigits) {
  let amount = value;
  if (!Number.isFinite(amount)) return ["—", ""];
  let index = 0;
  while (Math.abs(amount) >= 1000 && index < units.length - 1) {
    index++;
    amount = value / 1000 ** index;
  }
  let digits = index ? scaledDigits(amount) : amount.toFixed(0);
  if (Math.abs(Number(digits)) >= 1000 && index < units.length - 1) {
    index++;
    digits = scaledDigits(value / 1000 ** index);
  }
  return [digits, units[index]];
}

export function compactCurrency(amount, currency) {
  if (!Number.isFinite(amount)) return "—";
  return (currency === "CNY" ? "¥" : "$") + formatParts(amount, (value) => value.toFixed(2)).join("");
}
