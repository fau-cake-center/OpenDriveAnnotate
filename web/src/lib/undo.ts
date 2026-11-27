// Generic undo/redo stack of async commands.

export interface Command {
  label: string;
  undo: () => Promise<void> | void;
  redo: () => Promise<void> | void;
}

export class UndoStack {
  private past: Command[] = [];
  private future: Command[] = [];
  private busy = false;

  constructor(private limit = 200, private onChange?: () => void) {}

  push(cmd: Command): void {
    this.past.push(cmd);
    if (this.past.length > this.limit) this.past.shift();
    this.future = [];
    this.onChange?.();
  }

  get canUndo(): boolean {
    return this.past.length > 0 && !this.busy;
  }

  get canRedo(): boolean {
    return this.future.length > 0 && !this.busy;
  }

  peekUndo(): string | null {
    return this.past.length ? this.past[this.past.length - 1].label : null;
  }

  peekRedo(): string | null {
    return this.future.length ? this.future[this.future.length - 1].label : null;
  }

  async undo(): Promise<string | null> {
    const cmd = this.past.pop();
    if (!cmd || this.busy) {
      if (cmd) this.past.push(cmd);
      return null;
    }
    this.busy = true;
    try {
      await cmd.undo();
      this.future.push(cmd);
      return cmd.label;
    } catch (e) {
      this.past.push(cmd);
      throw e;
    } finally {
      this.busy = false;
      this.onChange?.();
    }
  }

  async redo(): Promise<string | null> {
    const cmd = this.future.pop();
    if (!cmd || this.busy) {
      if (cmd) this.future.push(cmd);
      return null;
    }
    this.busy = true;
    try {
      await cmd.redo();
      this.past.push(cmd);
      return cmd.label;
    } catch (e) {
      this.future.push(cmd);
      throw e;
    } finally {
      this.busy = false;
      this.onChange?.();
    }
  }

  clear(): void {
    this.past = [];
    this.future = [];
    this.onChange?.();
  }
}
