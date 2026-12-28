const fs = require('fs').promises
const path = require('path')
const { randomUUID } = require('crypto')
const formatTime = require('../common/time')

// Define defaults in one place
const DEFAULTS = {
  directory: '',
  template: '{name}-{n}.{ext}',
  includeSubfolders: false,
  fileTypes: '*',
  startNumber: 1,
  preserveCase: true
}
const pathSeparatorPattern = /[\\/]/

const widgetInfo = {
  name: 'File Renamer',
  description: 'Batch rename files in a folder using customizable templates',
  version: '1.0.0',
  author: 'ZHAO Xudong',
  type: 'once',
  builtin: true,
  configs: [
    {
      name: 'directory',
      type: 'string',
      default: DEFAULTS.directory,
      description: 'The directory containing files to rename'
    },
    {
      name: 'template',
      type: 'string',
      default: DEFAULTS.template,
      description: 'Template for new file names. Available tags:\n{n} - Sequential number (e.g., 1, 2, 3)\n{n:padding} - Padded number (e.g., {n:3} => 001, 002)\n{name} - Original filename without extension\n{ext} - File extension\n{date} - File creation date (YYYY-MM-DD)\n{time} - File creation time (HH-mm-ss)\n{random} - Random string'
    },
    {
      name: 'includeSubfolders',
      type: 'boolean',
      default: DEFAULTS.includeSubfolders,
      description: 'Process files in subfolders'
    },
    {
      name: 'fileTypes',
      type: 'string',
      default: DEFAULTS.fileTypes,
      description: 'Comma-separated list of file extensions (e.g., jpg,png,gif) or * for all'
    },
    {
      name: 'startNumber',
      type: 'number',
      default: DEFAULTS.startNumber,
      description: 'Starting number for sequential naming'
    },
    {
      name: 'preserveCase',
      type: 'boolean',
      default: DEFAULTS.preserveCase,
      description: 'Preserve case of original filenames'
    }
  ]
}

async function getFiles (dir, fileTypes, includeSubfolders) {
  const files = await fs.readdir(dir, { withFileTypes: true })
  let results = []
  for (const file of files) {
    const fullPath = path.join(dir, file.name)
    if (file.isDirectory() && includeSubfolders) {
      results = results.concat(await getFiles(fullPath, fileTypes, includeSubfolders))
    } else if (file.isFile()) {
      const ext = path.extname(file.name).toLowerCase().slice(1)
      if (fileTypes === '*' || fileTypes.split(',').map(t => t.trim().toLowerCase()).includes(ext)) {
        results.push(fullPath)
      }
    }
  }
  return results
}

function processTemplate (template, filePath, index, startNumber, preserveCase, stats) {
  const parsedPath = path.parse(filePath)
  const date = new Date(stats.birthtime)
  const replacements = {
    n: (padding) => {
      const num = startNumber + index
      return padding ? String(num).padStart(parseInt(padding), '0') : String(num)
    },
    name: () => preserveCase ? parsedPath.name : parsedPath.name.toLowerCase(),
    ext: () => parsedPath.ext.slice(1),
    date: () => formatTime(date).split(' ')[0],
    time: () => date.toTimeString().split(' ')[0].replace(/:/g, '-'),
    random: () => Math.random().toString(36).substring(2, 8),
    parent: () => parsedPath.dir.split(path.sep).pop()
  }

  let result = template
  for (const [tag, func] of Object.entries(replacements)) {
    // Handle tags with parameters like {n:3}
    result = result.replace(new RegExp(`{${tag}(?::([^}]+))?}`, 'g'), (match, param) => func(param))
  }
  return result
}

function resolveRenamePath (dir, newName) {
  if (typeof newName !== 'string' || !newName.trim() || newName === '.' || newName === '..') {
    throw new Error('Template produced an invalid file name')
  }

  if (pathSeparatorPattern.test(newName)) {
    throw new Error('Template must not include path separators')
  }

  const newPath = path.resolve(dir, newName)
  const relativePath = path.relative(dir, newPath)

  if (relativePath.startsWith('..') || path.isAbsolute(relativePath)) {
    throw new Error('Template must keep files within the source directory')
  }

  return newPath
}

// Check every new name before the first rename, so that no file is lost when
// two files get the same name or the name belongs to another file.
async function checkOverwrite (renames) {
  const ignoreCase = ['win32', 'darwin'].includes(process.platform)
  const key = file => ignoreCase ? file.toLowerCase() : file
  const sources = new Set(renames.map(({ oldPath }) => key(oldPath)))
  const targets = new Set()
  for (const { newPath } of renames) {
    const target = key(newPath)
    const exists = !sources.has(target) && await fs.lstat(newPath).then(() => true, err => {
      if (err.code !== 'ENOENT') throw err
      return false
    })
    if (exists || targets.has(target)) {
      throw new Error(`No files renamed, more than one file would be named ${path.basename(newPath)}`)
    }
    targets.add(target)
  }
  return renames.filter(({ oldPath }) => targets.has(key(oldPath)))
}

async function checkFile (file, expected) {
  const stat = await fs.lstat(file, { bigint: true })
  if (!stat.isFile() || stat.dev !== expected.dev || stat.ino !== expected.ino) {
    throw new Error(`File changed during rename: ${file}`)
  }
}

// link creates the destination exclusively, even if it appeared after preflight.
// Fail closed on volumes without hard links. rename would replace an existing file.
async function moveExclusive (from, to, expected) {
  await checkFile(from, expected)
  await fs.link(from, to)
  try {
    await checkFile(to, expected)
    await checkFile(from, expected)
    await fs.unlink(from)
  } catch (err) {
    try {
      await checkFile(from, expected)
      await checkFile(to, expected)
      await fs.unlink(to)
    } catch (cleanup) {
      throw new Error(`${err.message}. Check ${from} and ${to}: ${cleanup.message}`)
    }
    throw err
  }
}

async function renameAll (renames, originals) {
  const inTheWay = await checkOverwrite(renames)
  const done = []
  const move = async (from, to, expected) => {
    await moveExclusive(from, to, expected)
    done.push({ from, to, expected })
  }
  try {
    // A file that has a name another file needs moves to a temporary name first
    const parked = new Map()
    for (const { oldPath, newPath } of inTheWay) {
      if (oldPath === newPath) continue
      const temp = path.join(path.dirname(oldPath), `.electerm-rename-${randomUUID()}`)
      const expected = originals.get(oldPath)
      await move(oldPath, temp, expected)
      parked.set(oldPath, temp)
    }
    for (const { oldPath, newPath } of renames) {
      if (oldPath === newPath) continue
      await move(parked.get(oldPath) || oldPath, newPath, originals.get(oldPath))
    }
  } catch (err) {
    const failures = []
    for (const { from, to, expected } of done.reverse()) {
      try {
        await moveExclusive(to, from, expected)
      } catch (rollback) {
        failures.push(`${to} -> ${from}: ${rollback.message}`)
      }
    }
    if (failures.length) {
      throw new Error(`${err.message}. Rollback incomplete: ${failures.join('; ')}`)
    }
    throw err
  }
}

async function widgetRun (params = {}) {
  const config = {
    ...DEFAULTS,
    ...params
  }

  const {
    directory,
    template,
    includeSubfolders,
    fileTypes,
    startNumber,
    preserveCase
  } = config

  if (!directory) {
    return {
      success: false,
      error: 'Directory must be specified'
    }
  }

  try {
    const files = await getFiles(path.resolve(directory), fileTypes, includeSubfolders)
    const results = []
    const originals = new Map()

    for (let i = 0; i < files.length; i++) {
      const filePath = files[i]
      const dir = path.dirname(filePath)
      const stats = await fs.lstat(filePath, { bigint: true })
      originals.set(filePath, stats)
      const newName = processTemplate(template, filePath, i, startNumber, preserveCase, stats)
      const newPath = resolveRenamePath(dir, newName)

      results.push({
        oldPath: filePath,
        newPath,
        success: true
      })
    }
    await renameAll(results, originals)

    return {
      success: true,
      totalRenamed: files.length,
      msg: `Renamed ${files.length} files successfully`,
      details: results
    }
  } catch (error) {
    return {
      success: false,
      error: error.message,
      details: error
    }
  }
}

module.exports = {
  widgetInfo,
  widgetRun
}
