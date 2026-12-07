export function isWithinShardBounds(index, count) {
  return count >= 1 && index >= 1 && index <= count
}

export function parseShardSpec(option) {
  const match = /^--shard=(\d+)\/(\d+)$/.exec(option)
  const [index, count] = match ? [Number(match[1]), Number(match[2])] : [Number.NaN, Number.NaN]
  if (!isWithinShardBounds(index, count)) {
    throw new RangeError(
      `Invalid ${option}: expected --shard=<index>/<count> with 1 <= index <= count.`,
    )
  }
  return { index, count }
}

function assertPositiveShardCount(shardCount) {
  if (!Number.isInteger(shardCount) || shardCount < 1) {
    throw new RangeError(`Invalid shard count: ${shardCount}`)
  }
}

function findLightestBinIndex(bins) {
  let bestIdx = 0
  for (let i = 1; i < bins.length; i += 1) {
    if (bins[i].load < bins[bestIdx].load) {
      bestIdx = i
    }
  }
  return bestIdx
}

function weightOfItem(item, getKey, weights, defaultWeight) {
  const value = weights[getKey(item)]
  return typeof value === 'number' ? value : defaultWeight
}

function compareWeightedItems(a, b, getKey, weights, defaultWeight) {
  const diff =
    weightOfItem(b, getKey, weights, defaultWeight) - weightOfItem(a, getKey, weights, defaultWeight)
  return diff !== 0 ? diff : getKey(a).localeCompare(getKey(b))
}

export function packWeightedShards(items, shardCount, getKey, weights = {}, defaultWeight = 1) {
  assertPositiveShardCount(shardCount)
  const sorted = [...items].sort((a, b) => compareWeightedItems(a, b, getKey, weights, defaultWeight))
  const bins = Array.from({ length: shardCount }, () => ({ load: 0, files: [] }))

  for (const item of sorted) {
    const bin = bins[findLightestBinIndex(bins)]
    bin.files.push(item)
    bin.load += weightOfItem(item, getKey, weights, defaultWeight)
  }

  return bins.map((bin) => bin.files)
}
