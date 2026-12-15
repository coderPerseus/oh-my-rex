export function parseRecipients(spec: string, names: string[]) {
  const items = [
    ...new Set(
      spec
        .split(/[,，\s]+/)
        .filter(Boolean)
        .map((x) => x.replace(/^@/, '')),
    ),
  ]
  if (items.length === 1 && items[0] === 'all') return [...names]
  if (!items.length || items.some((x) => !names.includes(x))) throw Error('可选 ' + names)
  return items
}
