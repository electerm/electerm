import { cloneDeep, isEqual } from 'lodash-es'
import { addThemeTool, addQuickCommandTool, addTheme, addQuickCommand } from './agent-creators'
import { listSettings, updateSetting, validateSetting } from './agent-settings'
import {
  bookmarkEditFieldsTool, editBookmarkTool, editBookmark, getBookmarkEditSchema, loadBookmarkEditOptions, validateBookmarkEdit,
  deleteBookmarksTool, getBookmarkDeletion, deleteBookmarks
} from './agent-bookmarks'
import { z, type JsonSchema } from '../../common/zod'
import message from '../common/message'
import { getTerminalRef } from '../common/ref'
import { redactCredential } from './agent-redaction'
import { bookmarkSchemas } from '../../common/bookmark-schemas'
import { getBookmarkType } from '../../common/bookmark-export-filter'
import { sensitiveReadPath } from '../../common/mcp-transfer-guard'
import { requestAgentApproval } from './agent-approval'
import { canRememberAgentCommand } from './agent-permissions'
import { isReadOnlyAgentCommand, mentionsSensitivePath } from './agent-read-only-commands'
import { getIdleShellType } from '../terminal/idle-shell'
import {
  readAgentApprovalMode,
  readAgentCommandAllowlist,
  rememberAgentCommand
} from './agent-permission-preferences'

type ToolArgs = Record<string, unknown>
interface ParametersSchema {
  type: 'object'
  properties: Record<string, unknown>
  required?: readonly string[]
  additionalProperties?: boolean
}

export interface AgentTool {
  type: 'function'
  function: {
    name: string
    strict?: boolean
    description: string
    parameters: ParametersSchema
  }
}

interface CallOptions {
  signal: globalThis.AbortSignal
  onStart(args: ToolArgs): void
}

function buildAddBookmarkParameters (): ParametersSchema {
  const typeProperties: Record<string, JsonSchema> = {}
  for (const [type, schema] of Object.entries(bookmarkSchemas)) {
    typeProperties[type] = z.toJSONSchema(z.object(schema))
  }

  return {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: Object.keys(bookmarkSchemas),
        description: 'Bookmark type'
      },
      ...Object.fromEntries(
        Object.entries(typeProperties).map(([type, schema]) => [
          type,
          { type: 'object', description: `Fields for ${type} bookmark`, ...schema }
        ])
      )
    },
    required: ['type']
  }
}

function buildExportBookmarkParameters (): ParametersSchema {
  const types = Object.keys(bookmarkSchemas)
  const flag = (description: string) => ({
    type: 'boolean',
    description
  })
  return {
    type: 'object',
    properties: {
      type: {
        type: 'string',
        enum: [...types, 'any'],
        description: 'Bookmark type to match, or "any" (default) for every type.'
      },
      types: {
        type: 'array',
        items: { type: 'string', enum: types },
        description: 'Match any of several types. Same meaning as type, for a list.'
      },
      keyword: {
        type: 'string',
        description: 'Case-insensitive match on title, host, username, url, path or description.'
      },
      host: {
        type: 'string',
        description: 'Host contains this text.'
      },
      port: {
        type: 'number',
        description: 'Exact port. Default ports are filled in, so 22 matches an ssh bookmark that left the port empty.'
      },
      username: {
        type: 'string',
        description: 'Username contains this text.'
      },
      group: {
        type: 'string',
        description: 'Bookmark category id or title.'
      },
      authType: {
        type: 'string',
        enum: ['password', 'privateKey', 'profiles'],
        description: 'Auth type configured on the bookmark.'
      },
      hasPrivateKey: flag('true: only bookmarks carrying private key content or a private key path. false: only those without.'),
      hasPassword: flag('true: only bookmarks with a saved password. false: only those without.'),
      hasCertificate: flag('true: only bookmarks with a certificate. false: only those without.'),
      hasProxy: flag('true: only bookmarks going through a proxy. false: only those without.'),
      hasSshTunnels: flag('true: only bookmarks with ssh tunnels defined. false: only those without.'),
      hasConnectionHoppings: flag('true: only bookmarks with connection hopping defined. false: only those without.'),
      hasQuickCommands: flag('true: only bookmarks with quick commands. false: only those without.'),
      ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Export exactly these bookmark ids.'
      }
    }
  }
}

export const agentTools: AgentTool[] = [
  addThemeTool,
  addQuickCommandTool,
  bookmarkEditFieldsTool,
  editBookmarkTool,
  deleteBookmarksTool,
  {
    type: 'function',
    function: {
      name: 'list_settings',
      strict: false,
      description: 'Discover editable electerm preferences. Omit key to list setting keys. Supply one key to get its type, constraints and live options with their stored values and display names. For themes, use query for a name and appearance for a light or dark interface. Each page contains up to 20 matches.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string', description: 'Setting key, e.g. language for the interface language.' },
          query: { type: 'string', description: 'For theme, match part of a name or ID, case-insensitively.' },
          appearance: { type: 'string', enum: ['dark', 'light'], description: 'For theme, filter by UI background brightness.' },
          offset: { type: 'integer', minimum: 0, description: 'For theme, use nextOffset with the same filters for the next page.' }
        },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'update_setting',
      description: 'Change one electerm preference requested by the user. Look up the key with list_settings first and use the exact option value and type.',
      parameters: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          value: {
            anyOf: [
              { type: 'string' }, { type: 'boolean' }, { type: 'number' },
              { type: 'array', items: { type: 'string' } },
              {
                type: 'array',
                items: {
                  type: 'object',
                  properties: { keyword: { type: 'string' }, color: { type: 'string' } },
                  required: ['keyword', 'color'],
                  additionalProperties: false
                }
              }
            ]
          }
        },
        required: ['key', 'value'],
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'send_terminal_command',
      description: 'Check get_terminal_status first and use syntax for the target shell. Send a command to the visible terminal and wait for idle output. After a timeout inspect status and output before retrying, as the command may already have run. Use run_background_command for long jobs on compatible POSIX shells.',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The shell command to execute'
          },
          tabId: {
            type: 'string',
            description: 'Terminal tab ID. Omit to use the active terminal.'
          }
        },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_terminal_output',
      description: 'Read the current visible output from a terminal.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'string',
            description: 'Terminal tab ID. Omit for active terminal.'
          },
          lines: {
            type: 'number',
            description: 'Number of recent lines to read (default 50).'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'open_local_terminal',
      description: 'Open a new local terminal tab. Returns the new tab ID.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_tabs',
      description: 'List all open terminal tabs with their IDs, titles, hosts, and types.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_active_tab',
      description: 'Get the currently active terminal tab.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'switch_tab',
      description: 'Switch to a different terminal tab.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'string',
            description: 'The tab ID to switch to.'
          }
        },
        required: ['tabId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'close_tab',
      description: 'Close a terminal tab by its ID. Use this to clean up tabs after a task is finished.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'string',
            description: 'The tab ID to close.'
          }
        },
        required: ['tabId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_bookmarks',
      strict: false,
      description: 'List saved bookmarks. Supply ids from list_bookmark_groups to inspect only the members of a folder.',
      parameters: {
        type: 'object',
        properties: { ids: { type: 'array', items: { type: 'string' }, description: 'Omit to list all bookmarks.' } },
        additionalProperties: false
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'list_bookmark_groups',
      description: 'List bookmark folders with their IDs, titles, direct bookmarkIds and child bookmarkGroupIds. Use these IDs to identify members of a requested folder.',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  },
  {
    type: 'function',
    function: {
      name: 'open_bookmark',
      description: 'Open a saved bookmark as a new terminal tab.',
      parameters: {
        type: 'object',
        properties: {
          id: {
            type: 'string',
            description: 'The bookmark ID to open.'
          }
        },
        required: ['id']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'add_bookmark',
      description: 'Create a new bookmark. Specify the type and provide type-specific fields. Supported types: ' + Object.keys(bookmarkSchemas).join(', ') + '.',
      parameters: buildAddBookmarkParameters()
    }
  },
  {
    type: 'function',
    function: {
      name: 'export_bookmarks',
      description: 'Open a panel that exports a filtered set of bookmarks to a JSON file. Use it when the user asks to export a subset of bookmarks, e.g. "all SSH bookmarks that use a private key": build the filter, call this once, and tell the user the panel is open. Matching runs inside the app, the user sees the matches and confirms the export there, and no bookmark field value (host, username, password, private key, ...) is returned to you.',
      parameters: buildExportBookmarkParameters()
    }
  },
  {
    type: 'function',
    function: {
      name: 'open_tab',
      description: 'Open a terminal tab directly with connection parameters without creating a bookmark. Supported types: ' + Object.keys(bookmarkSchemas).join(', ') + '.',
      parameters: buildAddBookmarkParameters()
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_list',
      description: 'List files and directories at a remote path via SFTP. Requires an SSH/FTP tab.',
      parameters: {
        type: 'object',
        properties: {
          remotePath: {
            type: 'string',
            description: 'Remote directory path to list.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_stat',
      description: 'Get file/directory stats (size, permissions, etc.) at a remote path via SFTP.',
      parameters: {
        type: 'object',
        properties: {
          remotePath: {
            type: 'string',
            description: 'Remote path to stat.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_read_file',
      description: 'Read the contents of a remote file via SFTP.',
      parameters: {
        type: 'object',
        properties: {
          remotePath: {
            type: 'string',
            description: 'Remote file path to read.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_del',
      description: 'Delete a remote file or directory via SFTP.',
      parameters: {
        type: 'object',
        properties: {
          remotePath: {
            type: 'string',
            description: 'Remote file or directory path to delete.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_upload',
      description: 'Upload a local file to a remote server via SFTP.',
      parameters: {
        type: 'object',
        properties: {
          localPath: {
            type: 'string',
            description: 'Local file path to upload.'
          },
          remotePath: {
            type: 'string',
            description: 'Remote destination path.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['localPath', 'remotePath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_download',
      description: 'Download a remote file to a local path via SFTP.',
      parameters: {
        type: 'object',
        properties: {
          remotePath: {
            type: 'string',
            description: 'Remote file path to download.'
          },
          localPath: {
            type: 'string',
            description: 'Local destination path.'
          },
          tabId: {
            type: 'string',
            description: 'SSH/FTP tab ID. Omit to use the active tab.'
          }
        },
        required: ['remotePath', 'localPath']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_transfer_list',
      description: 'List current active SFTP file transfers.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'sftp_transfer_history',
      description: 'List past SFTP file transfer history.',
      parameters: {
        type: 'object',
        properties: {}
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_terminal_status',
      description: 'Check before choosing shell syntax or retrying. Returns type, platform, shell, shellSource, shellVersion, cwd, default MCP executionMode, activity, password prompt, keepalive and the last 20 lines. Shell hints describe the launch session and may be unknown or differ inside nested shells. Idle only means no recent output.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'string',
            description: 'Tab ID. Omit for active terminal.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'cancel_terminal_command',
      description: 'Cancel the running command in a terminal by sending Ctrl+C.',
      parameters: {
        type: 'object',
        properties: {
          tabId: {
            type: 'string',
            description: 'Tab ID. Omit for active terminal.'
          }
        }
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'set_terminal_keepalive',
      description: 'Turn session keepalive on or off for a terminal. While on, a newline is written to the session whenever it has been idle, resetting shell idle timeouts so the connection is not killed. Use it before long work on a session nobody is typing into, e.g. a large SFTP transfer.',
      parameters: {
        type: 'object',
        properties: {
          enabled: {
            type: 'boolean',
            description: 'true to start sending keepalive, false to stop.'
          },
          tabId: {
            type: 'string',
            description: 'Tab ID. Omit for active terminal.'
          }
        },
        required: ['enabled']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'run_background_command',
      description: 'Check get_terminal_status first. Requires a POSIX environment with bash and nohup. Run a command in the background using nohup. The terminal is freed immediately. Returns a taskId for monitoring. Use get_background_task_status and get_background_task_log to check progress.',
      parameters: {
        type: 'object',
        properties: {
          command: {
            type: 'string',
            description: 'The shell command to run in the background.'
          },
          tabId: {
            type: 'string',
            description: 'Tab ID. Omit for active terminal.'
          }
        },
        required: ['command']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_background_task_status',
      description: 'Check if a background task is running, completed (with exit code), or unknown.',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'Task ID from run_background_command.'
          }
        },
        required: ['taskId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'get_background_task_log',
      description: 'Read the output log of a background task. Returns the last N lines.',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'Task ID from run_background_command.'
          },
          lines: {
            type: 'number',
            description: 'Number of recent lines to read (default 100).'
          }
        },
        required: ['taskId']
      }
    }
  },
  {
    type: 'function',
    function: {
      name: 'cancel_background_task',
      description: 'Cancel a running background task by killing its process.',
      parameters: {
        type: 'object',
        properties: {
          taskId: {
            type: 'string',
            description: 'Task ID from run_background_command.'
          }
        },
        required: ['taskId']
      }
    }
  }
]

// New tools require review until their implementation has been classified.
const readOnlyTools = new Set([
  'list_settings', 'get_bookmark_edit_schema',
  'list_tabs', 'get_active_tab', 'list_bookmarks', 'list_bookmark_groups',
  'get_terminal_output', 'get_terminal_status',
  'sftp_list', 'sftp_stat',
  'sftp_transfer_list', 'sftp_transfer_history',
  'get_background_task_status', 'get_background_task_log'
])

async function approveAgentTool (
  name: string,
  args: ToolArgs,
  properties: ParametersSchema['properties'],
  signal: globalThis.AbortSignal
) {
  const declaredArgs = Object.keys(args).every(key => Object.hasOwn(properties, key))
  if (declaredArgs && readOnlyTools.has(name)) return true
  if (declaredArgs && name === 'sftp_read_file' && typeof args.remotePath === 'string' &&
      args.remotePath.trim() && !sensitiveReadPath(args.remotePath)) return true
  if (name !== 'delete_bookmarks' && readAgentApprovalMode() === 'auto') return true

  const foreground = name === 'send_terminal_command'
  const { command, tabId } = args
  let allowRemember = false
  if (declaredArgs && (foreground || name === 'run_background_command') &&
      typeof tabId === 'string' && canRememberAgentCommand(command)) {
    const saved = readAgentCommandAllowlist().includes(command)
    // A missing shell classification falls through to the approval dialog.
    const shell = foreground && !saved ? await getIdleShellType(tabId).catch(() => '') : ''
    try {
      // Read the target's live OSC cwd after any asynchronous SSH probe.
      const tracker = getTerminalRef(tabId)?.cmdAddon
      const cwd = tracker?.hasShellIntegration() ? tracker.getCwd() : ''
      allowRemember = !mentionsSensitivePath(command, cwd)
    } catch {
      allowRemember = false
    }
    if (allowRemember && (saved || (shell && isReadOnlyAgentCommand(command, shell)))) return true
  }

  if (signal.aborted) return false
  const decision = await requestAgentApproval({ name, args, allowRemember, signal })
  if (signal.aborted) return false
  if (decision === 'remember' && allowRemember && typeof command === 'string' && !rememberAgentCommand(command)) {
    message.warning('Approved for this run. The command couldn’t be saved to the allowed commands list.')
  }
  return decision === 'once' || (decision === 'remember' && allowRemember)
}

function isToolArgs (value: unknown): value is ToolArgs {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

// Return null when review stops the turn. Only publish the running state when
// the reviewed arguments are about to reach the tool.
export async function executeToolCall (toolName: string, input: unknown, { signal, onStart }: CallOptions): Promise<string | null> {
  const store = window.store
  const tool = agentTools.find(tool => tool.function.name === toolName)
  if (!tool) throw new Error(`Unknown agent tool: ${toolName}`)
  if (!isToolArgs(input)) {
    throw new Error('Tool arguments must be an object')
  }

  let args = input
  // Resolve an implicit target once. Switching tabs while a dialog is open
  // must not change which terminal or SFTP session receives the operation.
  const { properties, required } = tool.function.parameters
  if (tool.function.parameters.additionalProperties === false &&
      Object.keys(args).some(key => !Object.hasOwn(properties, key))) {
    throw new Error('Unexpected tool argument')
  }
  if (properties.tabId) {
    if (!required?.includes('tabId') && !args.tabId) {
      if (!store.activeTabId) throw new Error('No active tab')
      args = { ...args, tabId: store.activeTabId }
    }
    requireText(args, 'tabId')
  }

  const needsTheme = () => toolName === 'update_setting' && args.key === 'theme' && store.needsItermTheme(args.value)
  if ((toolName === 'list_settings' && args.key === 'theme') || needsTheme()) await store.fetchItermThemes()
  if (toolName === 'update_setting') validateSetting(args)
  let deletion
  let editOptions
  let reviewedBookmark
  let approvalArgs = args
  if (toolName === 'delete_bookmarks') {
    deletion = cloneDeep(getBookmarkDeletion(args))
    const { bookmarks, groupTitle } = deletion
    if (!bookmarks.length) {
      if (signal.aborted) return null
      onStart(args)
      return JSON.stringify({ deleted: 0 })
    }
    // Keep the preview local to the approval dialog, out of chat history and tool results.
    approvalArgs = {
      matched: bookmarks.length,
      ...args,
      title: groupTitle,
      bookmarks: bookmarks.map(b => {
        const endpoint = redactCredential('url', b.host || b.url) || b.path
        return [getBookmarkType(b), redactCredential('title', b.title), endpoint, b.id].filter(Boolean).join(' · ')
      })
    }
  }
  if (toolName === 'edit_bookmark' || toolName === 'get_bookmark_edit_schema') {
    editOptions = await loadBookmarkEditOptions(args)
    if (toolName === 'edit_bookmark') {
      validateBookmarkEdit(args, editOptions)
      reviewedBookmark = cloneDeep(store.bookmarks.find(b => b.id === args.id))
    }
  }
  const approved = await approveAgentTool(toolName, approvalArgs, properties, signal)
  if (!approved || signal.aborted) return null
  // Sync can replace the single startup scheme while approval is open.
  if (needsTheme()) {
    await store.fetchItermThemes()
    if (signal.aborted) return null
  }
  if (reviewedBookmark && !isEqual(reviewedBookmark, store.bookmarks.find(b => b.id === args.id))) {
    throw new Error('The bookmark changed during approval. Review its current settings before retrying.')
  }
  onStart(args)
  if (deletion) return JSON.stringify(deleteBookmarks(args, deletion))
  if (editOptions) {
    return JSON.stringify(toolName === 'edit_bookmark'
      ? editBookmark(args, editOptions)
      : getBookmarkEditSchema(args, editOptions))
  }
  return dispatchToolCall(toolName, args)
}

function requireText<Key extends string> (args: ToolArgs, key: Key): asserts args is ToolArgs & Record<Key, string> {
  if (typeof args[key] !== 'string') throw new Error(`Expected a string for ${key}`)
}

function isProtocol (type: unknown): type is keyof typeof bookmarkSchemas {
  return typeof type === 'string' && Object.hasOwn(bookmarkSchemas, type)
}

// The model supplies a per-protocol object. Narrow its endpoint here and
// leave optional fields and the session denylist to the connection store.
function connectionArgs (args: ToolArgs) {
  const { type } = args
  if (!isProtocol(type)) throw new Error('Unknown bookmark type')
  const fields = args[type] ?? {}
  if (!isToolArgs(fields)) throw new Error('Expected bookmark fields')
  if (Object.hasOwn(fields, 'type') && fields.type !== type) throw new Error('Mismatched bookmark type')
  if (type === 'local') return { type, ...fields }
  if (type === 'web') {
    requireText(fields, 'url')
    return { type, ...fields }
  }
  if (type === 'serial') {
    requireText(fields, 'path')
    return { type, ...fields }
  }
  requireText(fields, 'host')
  return { type, ...fields }
}

async function dispatchToolCall (toolName: string, args: ToolArgs) {
  const store = window.store
  switch (toolName) {
    case 'add_theme':
      return JSON.stringify(addTheme(args))
    case 'add_quick_command':
      return JSON.stringify(addQuickCommand(args))
    case 'list_settings':
      return JSON.stringify(listSettings(args))
    case 'update_setting':
      return JSON.stringify(await updateSetting(args))
    case 'send_terminal_command': {
      requireText(args, 'command')
      requireText(args, 'tabId')
      store.mcpSendTerminalCommand(args)
      const idleResult = await store.mcpWaitForTerminalIdle({
        tabId: args.tabId,
        timeout: 30000,
        lines: 100
      })
      return JSON.stringify(idleResult)
    }
    case 'get_terminal_output':
      return JSON.stringify(store.mcpGetTerminalOutput(args))
    case 'open_local_terminal':
      return JSON.stringify(store.mcpOpenLocalTerminal())
    case 'list_tabs':
      return JSON.stringify(store.mcpListTabs())
    case 'get_active_tab':
      return JSON.stringify(store.mcpGetActiveTab())
    case 'switch_tab':
      requireText(args, 'tabId')
      return JSON.stringify(store.mcpSwitchTab(args))
    case 'close_tab':
      requireText(args, 'tabId')
      return JSON.stringify(store.mcpCloseTab(args))
    case 'list_bookmarks': {
      if (args.ids !== undefined && (!Array.isArray(args.ids) || !args.ids.every(id => typeof id === 'string'))) {
        throw new Error('Expected a list of bookmark IDs')
      }
      const ids = args.ids && new Set<unknown>(args.ids)
      const bookmarks = store.mcpListBookmarks()
      const matches = ids ? bookmarks.filter(b => ids.has(b.id)) : bookmarks
      return JSON.stringify(matches.map(b => ({ ...b, type: getBookmarkType(b) })), redactCredential)
    }
    case 'list_bookmark_groups':
      return JSON.stringify(store.mcpListBookmarkGroups())
    case 'open_bookmark':
      if (typeof args.id !== 'string' && typeof args.id !== 'number') throw new Error('Expected a bookmark ID')
      return JSON.stringify(store.mcpOpenBookmark({ id: args.id }))
    case 'add_bookmark':
      return JSON.stringify(await store.mcpAddBookmark(connectionArgs(args)))
    case 'export_bookmarks':
      return JSON.stringify(store.mcpExportBookmarks(args))
    case 'open_tab':
      return JSON.stringify(store.mcpOpenTab(connectionArgs(args)))
    case 'sftp_list':
      requireText(args, 'remotePath')
      return JSON.stringify(await store.mcpSftpList(args))
    case 'sftp_stat':
      requireText(args, 'remotePath')
      return JSON.stringify(await store.mcpSftpStat(args))
    case 'sftp_read_file':
      requireText(args, 'remotePath')
      return JSON.stringify(await store.mcpSftpReadFile(args))
    case 'sftp_del':
      requireText(args, 'remotePath')
      return JSON.stringify(await store.mcpSftpDel(args))
    case 'sftp_upload':
      requireText(args, 'remotePath')
      requireText(args, 'localPath')
      return JSON.stringify(await store.mcpSftpUpload(args))
    case 'sftp_download':
      requireText(args, 'remotePath')
      requireText(args, 'localPath')
      return JSON.stringify(await store.mcpSftpDownload(args))
    case 'sftp_transfer_list':
      return JSON.stringify(store.mcpSftpTransferList())
    case 'sftp_transfer_history':
      return JSON.stringify(store.mcpSftpTransferHistory())
    case 'get_terminal_status':
      return JSON.stringify(store.mcpGetTerminalStatus(args))
    case 'cancel_terminal_command':
      return JSON.stringify(store.mcpCancelTerminalCommand(args))
    case 'set_terminal_keepalive':
      if (typeof args.enabled !== 'boolean') throw new Error('Expected a boolean for enabled')
      return JSON.stringify(store.mcpSetTerminalKeepalive({ ...args, enabled: args.enabled }))
    case 'run_background_command':
      requireText(args, 'command')
      return JSON.stringify(store.mcpRunBackgroundCommand(args))
    case 'get_background_task_status':
      requireText(args, 'taskId')
      return JSON.stringify(await store.mcpGetBackgroundTaskStatus(args))
    case 'get_background_task_log':
      requireText(args, 'taskId')
      return JSON.stringify(await store.mcpGetBackgroundTaskLog(args))
    case 'cancel_background_task':
      requireText(args, 'taskId')
      return JSON.stringify(await store.mcpCancelBackgroundTask(args))
    default:
      throw new Error(`Unknown agent tool: ${toolName}`)
  }
}
