const LANGUAGE_BY_EXTENSION: Record<string, string> = {
  '.bat': 'bat',
  '.c': 'cpp',
  '.cjs': 'javascript',
  '.cmd': 'bat',
  '.conf': 'ini',
  '.config': 'ini',
  '.cpp': 'cpp',
  '.cs': 'csharp',
  '.css': 'css',
  '.env': 'ini',
  '.go': 'go',
  '.h': 'cpp',
  '.hpp': 'cpp',
  '.htm': 'html',
  '.html': 'html',
  '.ini': 'ini',
  '.java': 'java',
  '.js': 'javascript',
  '.json': 'json',
  '.jsonc': 'json',
  '.jsonl': 'json',
  '.jsx': 'javascript',
  '.less': 'less',
  '.md': 'markdown',
  '.markdown': 'markdown',
  '.mjs': 'javascript',
  '.php': 'php',
  '.ps1': 'powershell',
  '.py': 'python',
  '.rb': 'ruby',
  '.rs': 'rust',
  '.scss': 'scss',
  '.sh': 'shell',
  '.sql': 'sql',
  '.svg': 'xml',
  '.toml': 'ini',
  '.ts': 'typescript',
  '.tsx': 'typescript',
  '.vue': 'html',
  '.xml': 'xml',
  '.yaml': 'yaml',
  '.yml': 'yaml',
}

/** Map a file path to one of the Monaco languages registered in `@/utils/monaco`. */
export function languageForPath(path: string): string {
  const fileName = path.slice(path.lastIndexOf('/') + 1).toLowerCase()
  if (fileName === '.env')
    return 'ini'
  const dot = fileName.lastIndexOf('.')
  if (dot <= 0)
    return 'plaintext'
  return LANGUAGE_BY_EXTENSION[fileName.slice(dot)] ?? 'plaintext'
}
