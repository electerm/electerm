/**
 * Does a command line run only part of a suite's tests?
 *
 * A subset measurement must never replace a whole-spec one: the partitioner
 * prices a spec from its file duration, and a grep/shard/`file:line` run pays
 * only a fraction of it. Shared by the group runner, which names the report,
 * and the reporters, which can also be invoked directly.
 */

// commander accepts attached short values (-gfoo), so these cannot be anchored
// to a word boundary the way the long flags can
const PW_SHORT = /^-[gGx]/
const PW_LONG = /^--(grep|grep-invert|shard|last-failed|test-list|test-list-invert|repeat-each|max-failures)(=|$)/
// Playwright parses any positional as <regex>:line[:column], not just a full
// spec path, and a line selects one test out of the file
const PW_POSITION = /:\d+(?::\d+)?$/

function playwrightSelectsTests (argv) {
  return argv.some(a => PW_SHORT.test(a) || PW_LONG.test(a) ||
    (!a.startsWith('-') && PW_POSITION.test(a)))
}

const NODE_SELECT = /^--test-(name-pattern|skip-pattern|only|shard|rerun-failures)(=|$)/

function nodeSelectsTests (argv) {
  return argv.some(a => NODE_SELECT.test(a))
}

module.exports = { playwrightSelectsTests, nodeSelectsTests }
