/** Bumps a trailing digit run ("REG-042" → "REG-043"); otherwise appends "-1". */
function nextNumberedValue(value) {
  const raw = String(value ?? "").trim();
  if (!raw) return null;
  const match = /^(.*?)(\d+)$/.exec(raw);
  if (!match) return `${raw}-1`;
  const [, prefix, digits] = match;
  return `${prefix}${String(Number(digits) + 1).padStart(digits.length, "0")}`;
}

function uniqueConstraintIncludes(error, field) {
  if (error?.code !== "P2002") return false;
  const target = error.meta?.target;
  if (!target) return false;
  if (Array.isArray(target)) return target.includes(field);
  return String(target)
    .split(",")
    .map((part) => part.trim())
    .includes(field);
}

module.exports = { nextNumberedValue, uniqueConstraintIncludes };
