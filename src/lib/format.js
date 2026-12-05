const numberFormat = new Intl.NumberFormat("ru-RU");

export function formatQuantity(value) {
  return numberFormat.format(value);
}
