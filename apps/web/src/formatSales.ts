const dateTime = new Intl.DateTimeFormat('zh-CN', {
  timeZone: 'Asia/Shanghai', dateStyle: 'short', timeStyle: 'short', hourCycle: 'h23',
});
const integer = new Intl.NumberFormat('zh-CN');

export const formatDateTime = (value: string) => dateTime.format(new Date(value));
export const formatCount = (value: string) => integer.format(BigInt(value));

export function formatAmount(amount: string) {
  const negative = amount.startsWith('-');
  const absolute = negative ? amount.slice(1) : amount;
  const separator = absolute.indexOf('.');
  return `${negative ? '-' : ''}¥${formatCount(absolute.slice(0, separator))}${absolute.slice(separator)}`;
}
