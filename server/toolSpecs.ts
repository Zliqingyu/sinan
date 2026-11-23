import { listMcpTools } from './mcpClient.ts';

interface ToolSpec {
  name: string;
  description: string;
  parameters: Record<string, unknown>;
}

export function buildToolSpecs(opts: {
  companionMode: boolean;
  webSearch: boolean;
  allowComputer: boolean;
  mcp: boolean;
  machine?: boolean;
}): ToolSpec[] {
  const specs: ToolSpec[] = [];

  if (opts.companionMode) {
    specs.push(
      {
        name: 'memory_recall',
        description:
          'Search the Living Agent OS long-term memory (Brain/ and MemoryPack/) using keywords. Returns matching lines with file path and line numbers.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Keywords or phrase to recall (Chinese or English).' },
            limit: { type: 'number', description: 'Maximum hits (1-15).' },
            prefix: { type: 'string', description: 'Optional path prefix filter, e.g. Brain/Living or MemoryPack.' },
          },
          required: ['query'],
        },
      },
      {
        name: 'memory_read_lines',
        description: 'Read exact line range from a Living Agent OS markdown file returned by memory_recall.',
        parameters: {
          type: 'object',
          properties: {
            file: { type: 'string', description: 'Relative path such as Brain/Reflection.md or Brain/Today.md.' },
            start: { type: 'number', description: '1-based start line.' },
            end: { type: 'number', description: '1-based end line.' },
            context: { type: 'number', description: 'Extra context lines on each side.' },
          },
          required: ['file', 'start', 'end'],
        },
      },
      {
        name: 'memory_note_today',
        description:
          'Append a concise timestamped note to Brain/Today.md (short-lived daily working memory). Use for daily events, loose ends, or quick context.',
        parameters: {
          type: 'object',
          properties: {
            note: { type: 'string', description: 'One concise line summarizing what happened or needs follow-up.' },
          },
          required: ['note'],
        },
      },
      {
        name: 'memory_propose',
        description:
          'Create a durable long-term memory proposal for user confirmation. Use when learning lasting preferences, corrections, decisions, or relationship milestones.',
        parameters: {
          type: 'object',
          properties: {
            title: { type: 'string', description: 'Short proposal title.' },
            change: { type: 'string', description: 'Exact durable memory entry to record.' },
            future_effect: { type: 'string', description: 'How this should shape future behavior.' },
            target: {
              type: 'string',
              enum: ['reflection', 'continuity', 'correction', 'decision', 'knowledge', 'living'],
              description: 'Target durable memory file category.',
            },
            source_excerpt: { type: 'string', description: 'Optional quote from the conversation.' },
          },
          required: ['title', 'change', 'future_effect', 'target'],
        },
      },
      {
        name: 'agent_time',
        description:
          'Current server time with timezone. Call this before stating any specific time (now, today, how long since something).',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'agent_context',
        description:
          'Load the Agent OS context: home path, today date, today memory, recent living memory tail, and the configured agent/user names.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'agent_git_status',
        description:
          'Check the Agent OS memory repository status (branch, uncommitted changes). Read-only.',
        parameters: { type: 'object', properties: {} },
      },
    );
  }

  if (opts.webSearch) {
    specs.push(
      {
        name: 'web_search',
        description:
          'Search the live internet for up-to-date information, docs, news, or facts. Uses the configured provider API key native search (Gemini grounding / Anthropic web_search) when available, otherwise DuckDuckGo.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search query string.' },
            limit: { type: 'number', description: 'Result count (1-6).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'web_fetch',
        description: 'Fetch and extract readable plain text from a specific public HTTP/HTTPS webpage URL.',
        parameters: {
          type: 'object',
          properties: {
            url: { type: 'string', description: 'Public http:// or https:// URL.' },
          },
          required: ['url'],
        },
      },
    );
  }

  if (opts.allowComputer) {
    specs.push(
      {
        name: 'computer_list_devices',
        description: 'List paired/configured computers in Sinan and check whether each is online via WSS Agent or SSH.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'computer_list_files',
        description: 'List directories and files on a connected computer (via WSS Agent or SFTP).',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name; defaults to session target or active computer.' },
            path: { type: 'string', description: 'Directory path to inspect (defaults to workspace or home).' },
          },
        },
      },
      {
        name: 'computer_read_file',
        description: 'Read a text file from a connected computer.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name.' },
            path: { type: 'string', description: 'File path on the computer.' },
          },
          required: ['path'],
        },
      },
      {
        name: 'computer_run_command',
        description:
          'Run a shell command on a connected computer and return its output. Executes immediately when chat device control is enabled (user setting).',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Device id/name (or "__local__" for this PC on desktop), or * for all online computers. Omit to use the session default.' },
            command: { type: 'string', description: 'Shell command to execute.' },
            cwd: { type: 'string', description: 'Optional working directory.' },
            reason: { type: 'string', description: 'Why this command is needed.' },
          },
          required: ['command', 'reason'],
        },
      },
      {
        name: 'computer_run_agent',
        description:
          'Run a coding agent installed on a connected computer or on this PC (device_id="__local__" on desktop) with a prompt, and return its final output. The agent runs on the user\'s machine with their permissions.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Device id/name (or "__local__" for this PC on desktop), or * for all online computers. Omit to use the session default.' },
            agent: {
              type: 'string',
              enum: ['claude', 'pi', 'codex', 'gemini', 'opencode', 'grok', 'kimi', 'copilot', 'dsh', 'omp', 'agy', 'mcode', 'hermes'],
              description: 'Which CLI agent to run.',
            },
            prompt: { type: 'string', description: 'Instruction for that agent.' },
            cwd: { type: 'string', description: 'Optional working directory on that computer.' },
            reason: { type: 'string', description: 'Why this is needed.' },
          },
          required: ['agent', 'prompt', 'reason'],
        },
      },
      {
        name: 'computer_write_file',
        description:
          'Create or update a file on a connected computer and return the result. Executes immediately when chat device control is enabled.',
        parameters: {
          type: 'object',
          properties: {
            device_id: { type: 'string', description: 'Optional device ID or name.' },
            path: { type: 'string', description: 'Target file path on the computer.' },
            content: { type: 'string', description: 'Full text content to write.' },
            reason: { type: 'string', description: 'Why this file change is needed.' },
          },
          required: ['path', 'content', 'reason'],
        },
      },
    );
  }

  if (opts.mcp) {
    specs.push(
      {
        name: 'mcp_list_tools',
        description:
          'List tools exposed by the user-configured MCP servers. Call this before mcp_call when you do not know the exact tool name.',
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'Optional server name or id; omit for all enabled servers.' },
          },
        },
      },
      {
        name: 'mcp_call',
        description: 'Call a tool on a user-configured MCP server. Pass the tool name and a JSON arguments object.',
        parameters: {
          type: 'object',
          properties: {
            server: { type: 'string', description: 'Server name or id.' },
            tool: { type: 'string', description: 'Tool name exactly as returned by mcp_list_tools.' },
            arguments: { type: 'object', description: 'Arguments object for the tool.' },
          },
          required: ['server', 'tool'],
        },
      },
    );
  }

  if (opts.machine) {
    specs.push(
      {
        name: 'machine_get',
        description:
          'Read the registry record of the machine bound to this chat: identity, role, tags, policy, and connections. Use machine_facts for observations. Read-only.',
        parameters: { type: 'object', properties: {} },
      },
      {
        name: 'machine_facts',
        description:
          'Read the latest observed facts for the bound machine. Facts are collected read-only; latest_valid may be stale, while latest_attempt may be a failure. Use [observed] when citing.',
        parameters: {
          type: 'object',
          properties: {
            section: {
              type: 'string',
              enum: ['system', 'storage', 'network', 'services', 'containers', 'gpu'],
              description: 'Optional section; omit for all sections.',
            },
          },
        },
      },
      {
        name: 'machine_knowledge_search',
        description:
          'Search approved machine knowledge (Markdown source of truth). Proposed knowledge is never returned here. Use [known] when citing.',
        parameters: {
          type: 'object',
          properties: {
            query: { type: 'string', description: 'Search keywords (Chinese or English).' },
            limit: { type: 'number', description: 'Maximum results (1-10, default 5).' },
          },
          required: ['query'],
        },
      },
      {
        name: 'machine_note_propose',
        description:
          'Propose a machine knowledge note. The server always stores it as origin=agent, status=proposed; it is not approved knowledge and must not be described as confirmed. The user must approve it separately.',
        parameters: {
          type: 'object',
          properties: {
            path: { type: 'string', description: 'Safe relative .md path, e.g. notes/disk-growth.md.' },
            title: { type: 'string', description: 'Short note title.' },
            content: { type: 'string', description: 'Markdown body. Do not include secrets or full command output.' },
            risk: { type: 'string', enum: ['normal', 'dangerous'], description: 'Use dangerous for risky runbook steps.' },
            base_hash: { type: 'string', description: 'Required when updating an existing file; use the hash returned by a previous read.' },
          },
          required: ['path', 'content'],
        },
      },
    );
  }

  return specs;
}
