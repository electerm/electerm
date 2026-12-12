import generate from '../../common/uid'
import { maxThemeTextLength, requiredThemeProps, validateThemeText } from '../../common/terminal-theme'
import { defaultStepDelay, maxStepNameLength } from '../../common/quick-command-steps'
import templates from '../quick-commands/templates'

export const addThemeTool = {
  type: 'function',
  function: {
    name: 'add_theme',
    strict: false,
    description: 'Save a new custom electerm theme. To apply it when requested, use the returned ID with update_setting.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 30 },
        themeText: {
          type: 'string',
          maxLength: maxThemeTextLength,
          description: 'A complete palette, one key=value per line. Use hex UI colors and hex or rgba terminal colors. Match terminal:background to main and choose contrasting text. Required keys: ' + requiredThemeProps.join(', ')
        }
      },
      required: ['name', 'themeText'],
      additionalProperties: false
    }
  }
}

const maxDelay = 3600000
export const stepProperties = {
  command: { type: 'string', description: 'Shell command for this step. Available templates: ' + templates.map(t => '{{' + t + '}}').join(', ') },
  name: { type: 'string', maxLength: maxStepNameLength, description: 'Optional step label.' },
  delay: { type: 'integer', minimum: 0, maximum: maxDelay, description: 'Milliseconds before sending this step. Defaults to ' + defaultStepDelay + '.' },
  enter: { type: 'boolean', description: 'Press Enter after sending this step. Set false to only type it. Defaults to true.' }
}

export const addQuickCommandTool = {
  type: 'function',
  function: {
    name: 'add_quick_command',
    strict: false,
    description: 'Save a reusable quick command without running it. Supply one command step per operation, in order.',
    parameters: {
      type: 'object',
      properties: {
        name: { type: 'string', maxLength: 60 },
        commands: {
          type: 'array',
          minItems: 1,
          items: {
            type: 'object',
            properties: stepProperties,
            required: ['command'],
            additionalProperties: false
          }
        },
        labels: { type: 'array', items: { type: 'string' } }
      },
      required: ['name', 'commands'],
      additionalProperties: false
    }
  }
}

function itemName (name, limit) {
  if (typeof name !== 'string' || !name.trim() || name.trim().length > limit) {
    throw new Error('Expected a name of 1 to ' + limit + ' characters')
  }
  return name.trim()
}

export function addTheme ({ name, themeText }) {
  name = itemName(name, 30)
  const theme = validateThemeText(themeText, requiredThemeProps)
  const id = generate()
  window.store.addTheme({ ...theme, name, id })
  return { id, name }
}

function commandStep (step) {
  if (!step || typeof step.command !== 'string' || !step.command.trim() ||
      Object.keys(step).some(key => !Object.hasOwn(stepProperties, key))) {
    throw new Error('Expected a command step with nonempty command text')
  }
  const { command, name = '', delay = defaultStepDelay, enter = true } = step
  if (typeof name !== 'string' || name.length > maxStepNameLength) {
    throw new Error('Step label must be a string of at most ' + maxStepNameLength + ' characters')
  }
  if (typeof enter !== 'boolean' ||
      !Number.isInteger(delay) || delay < 0 || delay > maxDelay) {
    throw new Error('Invalid command step delay or enter value')
  }
  return { id: generate(), type: 'command', command, name, delay, enter }
}

export function addQuickCommand ({ name, commands, labels = [] }) {
  name = itemName(name, 60)
  if (!Array.isArray(commands) || !commands.length) throw new Error('Expected at least one command step')
  if (!Array.isArray(labels) || labels.some(label => typeof label !== 'string')) {
    throw new Error('Expected labels to be an array of strings')
  }
  const id = generate()
  window.store.addQuickCommand({ id, name, commands: commands.map(commandStep), labels, inputOnly: false })
  return { id, name }
}
