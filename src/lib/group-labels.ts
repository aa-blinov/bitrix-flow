// В Битриксе бывают две учётки с одним именем: живая и служебная (у Блинова #9 и #15),
// а ещё два проекта могут называться одинаково. В группировке это давало два заголовка
// «Александр Блинов» подряд, и было непонятно, почему задачи разделились. Добавляем
// номер только там, где подписи действительно совпали.
export function withUniqueGroupLabels<T extends { key: string; label: string }>(groups: T[]): T[] {
  const counts = new Map<string, number>();
  for (const group of groups) counts.set(group.label, (counts.get(group.label) || 0) + 1);
  return groups.map((group) => {
    if ((counts.get(group.label) || 0) < 2 || !group.key) return group;
    // Ключ фазы это «проект|фаза»: человеку полезнее номер фазы, а не всей пары.
    const suffix = group.key.includes('|') ? group.key.split('|')[1] : group.key;
    return { ...group, label: `${group.label} #${suffix}` };
  });
}
