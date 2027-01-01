/**
 * Groups quick commands under their labels, for the quick command panel and
 * the settings list. A quick command with several labels shows in each of
 * its groups. Labels sort by name, and quick commands with no label come
 * last, under the label ''. With `labels`, only those groups are kept.
 */

export const noLabel = ''

type LabeledCommand<T> = T & {
  labels?: readonly string[]
}

const byName = (a: string, b: string) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' })

export function getQuickCommandTags<T extends object> (commands: readonly LabeledCommand<T>[]) {
  return [...new Set(commands.flatMap(command => command.labels || []))]
}

export function hasLabels<T extends object> (list: readonly LabeledCommand<T>[]) {
  return list.some(qm => (qm.labels || []).some(Boolean))
}

export function groupByLabel<T extends object> (list: readonly LabeledCommand<T>[], labels: readonly string[] = []) {
  const groups = new Map<string, T[]>()
  const rest: T[] = []
  for (const qm of list) {
    const own = [...new Set((qm.labels || []).filter(Boolean))]
    if (!own.length) {
      rest.push(qm)
    }
    for (const label of own) {
      const items = groups.get(label)
      if (items) items.push(qm)
      else groups.set(label, [qm])
    }
  }
  const out = [...groups]
    .filter(([label]) => !labels.length || labels.includes(label))
    .sort(([a], [b]) => byName(a, b))
    .map(([label, items]) => ({ label, items }))
  if (rest.length && !labels.length) {
    out.push({ label: noLabel, items: rest })
  }
  return out
}
