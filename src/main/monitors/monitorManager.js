const EventEmitter = require('events');
const { AntigravityMonitor } = require('./antigravityMonitor');
const { CodexMonitor } = require('./codexMonitor');
const { DshMonitor } = require('./dshMonitor');
const { ClaudeCodeMonitor } = require('./claudeCodeMonitor');
const { MiniMaxMonitor } = require('./minimaxMonitor');
const { KimiMonitor } = require('./kimiMonitor');
const { MimoMonitor } = require('./mimoMonitor');

class MonitorManager extends EventEmitter {
  constructor(monitorConfig = {}) {
    super();
    this.monitors = {
      antigravity: new AntigravityMonitor(),
      codex: new CodexMonitor(),
      dsh: new DshMonitor(),
      claude: new ClaudeCodeMonitor(),
      minimax: new MiniMaxMonitor(),
      kimi: new KimiMonitor(),
      mimo: new MimoMonitor(),
    };
    this.states = Object.fromEntries(Object.keys(this.monitors).map(id => [id, 'idle']));

    for (const [key, mon] of Object.entries(this.monitors)) {
      mon.on('status', (evt) => {
        this.states[key] = evt.stillWorking ? 'working' : evt.state === 'completed' ? 'idle' : evt.state;
        this.emit('status', {
          ...evt,
          ...this.statusLists(),
        });
      });
    }

    // Delay the first poll until the pet manager and its listeners are ready.
    this.started = false;
    this.applyConfig(monitorConfig);
  }

  applyConfig(monitorConfig = {}) {
    for (const [key, mon] of Object.entries(this.monitors)) {
      const enabled = monitorConfig[key] !== false;
      if (this.started) mon.setEnabled(enabled);
      else mon.enabled = enabled;
      if (!enabled) {
        this.states[key] = 'idle';
      }
    }
  }

  setPollInterval(ms) {
    for (const monitor of Object.values(this.monitors)) monitor.setPollInterval(ms);
  }

  getActiveTools() {
    return Object.entries(this.states)
      .filter(([, state]) => state === 'working')
      .map(([tool]) => this.monitors[tool].label);
  }

  statusLists() {
    return {
      activeTools: this.getActiveTools(),
      approvalTools: Object.values(this.monitors).filter(mon => mon.approvals.size).map(mon => mon.toolId),
    };
  }

  startAll() {
    this.started = true;
    for (const mon of Object.values(this.monitors)) {
      mon.start();
    }
  }

  stopAll() {
    this.started = false;
    for (const mon of Object.values(this.monitors)) {
      mon.stop();
      this.states[mon.toolId] = 'idle';
    }
  }
}

module.exports = { MonitorManager };
