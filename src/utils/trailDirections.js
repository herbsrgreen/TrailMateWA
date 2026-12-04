export function getCurrentTrailDirection(trail, date = new Date()) {
  const rule = trail?.directionRule;
  if (rule?.type !== "day-of-month-parity") return null;

  return date.getDate() % 2 === 0
    ? rule.evenDirection
    : rule.oddDirection;
}

export function getTrailDirectionRotation(trail, direction) {
  const routeDirection = trail?.directionRule?.routeDirection;
  return direction && routeDirection && direction !== routeDirection ? 180 : 0;
}

export function getTrailDirectionSymbol(direction) {
  if (direction === "clockwise") return "↻";
  if (direction === "anti-clockwise") return "↺";
  return "";
}
