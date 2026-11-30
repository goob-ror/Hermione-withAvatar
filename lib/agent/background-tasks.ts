/**
 * Background task manager for long-running processes.
 * 
 * Prevents tool call spam when waiting for:
 * - Build processes (npm run build, cargo build, etc.)
 * - Dev servers (npm run dev with logs)
 * - Downloads (large files, dependencies)
 * - Installs (npm install, apt install, etc.)
 * 
 * Instead of multiple process_read calls hitting 50-tool limit,
 * the task runs in background and nudges Hermione when:
 * - Process completes
 * - Specific output pattern appears (e.g., "ready", "listening", "error")
 * - Timeout reached
 */

export type TaskStatus = 'running' | 'completed' | 'failed' | 'timeout'

export interface BackgroundTask {
  id: string
  type: 'process' | 'download' | 'install' | 'build'
  command?: string
  description: string
  status: TaskStatus
  processId?: string // from process_start
  startTime: number
  endTime?: number
  output: string[]
  error?: string
  nudgePattern?: RegExp // e.g., /ready|listening|error/i
  timeoutMs?: number
}

export class BackgroundTaskManager {
  private tasks = new Map<string, BackgroundTask>()
  private listeners = new Map<string, ((task: BackgroundTask) => void)[]>()

  /**
   * Start a background task.
   * Returns task ID for checking status later.
   */
  startTask(task: Omit<BackgroundTask, 'id' | 'status' | 'startTime' | 'output'>): string {
    const id = `task_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`
    const fullTask: BackgroundTask = {
      ...task,
      id,
      status: 'running',
      startTime: Date.now(),
      output: [],
    }
    this.tasks.set(id, fullTask)
    return id
  }

  /**
   * Update task status and output.
   * Calls listeners if task completed or pattern matched.
   */
  updateTask(id: string, update: Partial<BackgroundTask>): void {
    const task = this.tasks.get(id)
    if (!task) return

    Object.assign(task, update)

    // Check for nudge conditions
    if (update.output && task.nudgePattern) {
      const latestOutput = update.output[update.output.length - 1]
      if (task.nudgePattern.test(latestOutput)) {
        this.notifyListeners(id, task)
      }
    }

    // Check for completion
    if (update.status && update.status !== 'running') {
      task.endTime = Date.now()
      this.notifyListeners(id, task)
    }

    // Check for timeout
    if (task.timeoutMs && Date.now() - task.startTime > task.timeoutMs) {
      task.status = 'timeout'
      task.endTime = Date.now()
      this.notifyListeners(id, task)
    }
  }

  /**
   * Subscribe to task completion/nudge events.
   * Returns unsubscribe function.
   */
  onTaskEvent(taskId: string, callback: (task: BackgroundTask) => void): () => void {
    const listeners = this.listeners.get(taskId) || []
    listeners.push(callback)
    this.listeners.set(taskId, listeners)

    return () => {
      const updated = this.listeners.get(taskId)?.filter((cb) => cb !== callback) || []
      this.listeners.set(taskId, updated)
    }
  }

  private notifyListeners(taskId: string, task: BackgroundTask): void {
    const listeners = this.listeners.get(taskId) || []
    listeners.forEach((cb) => cb(task))
  }

  getTask(id: string): BackgroundTask | undefined {
    return this.tasks.get(id)
  }

  getAllTasks(): BackgroundTask[] {
    return Array.from(this.tasks.values())
  }

  getRunningTasks(): BackgroundTask[] {
    return this.getAllTasks().filter((t) => t.status === 'running')
  }

  /**
   * Clean up completed tasks older than 1 hour.
   */
  cleanup(): void {
    const hourAgo = Date.now() - 60 * 60 * 1000
    for (const [id, task] of this.tasks.entries()) {
      if (task.status !== 'running' && (task.endTime || 0) < hourAgo) {
        this.tasks.delete(id)
        this.listeners.delete(id)
      }
    }
  }
}

// Global singleton
export const backgroundTasks = new BackgroundTaskManager()

/**
 * ponytail: Integration needs:
 * - Hook into process_start to auto-create background tasks
 * - Polling service to check process_read and update task status
 * - UI indicator showing running background tasks
 * - Nudge mechanism to notify Hermione (event emitter to agent)
 * Add when background task workflow is implemented.
 */
