/**
 * Dev Server Manager: manages background dev server for auto-verification
 */

import { spawn, type ChildProcess } from 'child_process'
import { EventEmitter } from 'events'

export interface DevServerConfig {
  /** Command to start dev server (e.g., "npm run dev") */
  command: string
  /** Arguments for the command */
  args?: string[]
  /** Working directory */
  cwd: string
  /** Port the server runs on */
  port: number
  /** Pattern to detect "ready" state */
  readyPattern: RegExp
  /** Pattern to detect errors */
  errorPattern: RegExp
}

export interface DevServerStatus {
  running: boolean
  ready: boolean
  port: number
  url: string
  pid?: number
  startTime?: number
  lastError?: string
  logs: string[]
}

/**
 * Manages a background dev server process
 */
export class DevServerManager extends EventEmitter {
  private process: ChildProcess | null = null
  private config: DevServerConfig
  private status: DevServerStatus
  private logBuffer: string[] = []
  private readonly MAX_LOG_LINES = 100

  constructor(config: DevServerConfig) {
    super()
    this.config = config
    this.status = {
      running: false,
      ready: false,
      port: config.port,
      url: `http://localhost:${config.port}`,
      logs: [],
    }
  }

  /**
   * Start the dev server
   */
  async start(): Promise<void> {
    if (this.process) {
      throw new Error('Dev server already running')
    }

    return new Promise((resolve, reject) => {
      const [cmd, ...args] = this.config.command.split(' ')
      const allArgs = [...args, ...(this.config.args || [])]

      this.process = spawn(cmd, allArgs, {
        cwd: this.config.cwd,
        shell: true,
        stdio: 'pipe',
      })

      this.status.running = true
      this.status.ready = false
      this.status.startTime = Date.now()
      this.status.pid = this.process.pid

      let resolved = false

      // Capture stdout
      this.process.stdout?.on('data', (data: Buffer) => {
        const text = data.toString()
        this.addLog(text)

        // Check for ready state
        if (this.config.readyPattern.test(text)) {
          this.status.ready = true
          this.emit('ready', this.status)
          
          if (!resolved) {
            resolved = true
            resolve()
          }
        }

        // Check for errors
        if (this.config.errorPattern.test(text)) {
          this.status.lastError = text.trim()
          this.emit('error', text)
        }
      })

      // Capture stderr
      this.process.stderr?.on('data', (data: Buffer) => {
        const text = data.toString()
        this.addLog(`[stderr] ${text}`)
        
        if (this.config.errorPattern.test(text)) {
          this.status.lastError = text.trim()
          this.emit('error', text)
        }
      })

      // Handle process exit
      this.process.on('exit', (code) => {
        this.status.running = false
        this.status.ready = false
        this.emit('exit', code)
        
        if (!resolved) {
          resolved = true
          reject(new Error(`Dev server exited with code ${code}`))
        }
      })

      // Handle process errors
      this.process.on('error', (err) => {
        this.status.running = false
        this.status.ready = false
        this.status.lastError = err.message
        this.emit('error', err)
        
        if (!resolved) {
          resolved = true
          reject(err)
        }
      })

      // Timeout if not ready within 60 seconds
      setTimeout(() => {
        if (!resolved) {
          resolved = true
          reject(new Error('Dev server did not start within 60 seconds'))
        }
      }, 60_000)
    })
  }

  /**
   * Stop the dev server
   */
  stop(): void {
    if (this.process) {
      this.process.kill()
      this.process = null
      this.status.running = false
      this.status.ready = false
    }
  }

  /**
   * Restart the dev server
   */
  async restart(): Promise<void> {
    this.stop()
    await new Promise(resolve => setTimeout(resolve, 2000)) // Wait 2s
    await this.start()
  }

  /**
   * Get current status
   */
  getStatus(): DevServerStatus {
    return { ...this.status, logs: [...this.logBuffer] }
  }

  /**
   * Check if server is ready
   */
  isReady(): boolean {
    return this.status.ready
  }

  /**
   * Get recent logs
   */
  getLogs(lines = 50): string[] {
    return this.logBuffer.slice(-lines)
  }

  /**
   * Add log line to buffer
   */
  private addLog(text: string): void {
    const lines = text.split('\n').filter(l => l.trim())
    
    for (const line of lines) {
      this.logBuffer.push(line)
      
      // Keep buffer size manageable
      if (this.logBuffer.length > this.MAX_LOG_LINES) {
        this.logBuffer.shift()
      }
    }

    this.status.logs = [...this.logBuffer]
  }
}

/**
 * Global dev server instance
 */
let globalDevServer: DevServerManager | null = null

/**
 * Get or create the global dev server
 */
export function getDevServer(config?: DevServerConfig): DevServerManager {
  if (!globalDevServer && config) {
    globalDevServer = new DevServerManager(config)
  }

  if (!globalDevServer) {
    throw new Error('Dev server not initialized. Provide config on first call.')
  }

  return globalDevServer
}

/**
 * Stop and cleanup global dev server
 */
export function stopGlobalDevServer(): void {
  if (globalDevServer) {
    globalDevServer.stop()
    globalDevServer = null
  }
}
