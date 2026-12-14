const EventEmitter = require('events');
const { AntigravityMonitor } = require('./antigravityMonitor');
const { CodexMonitor } = require('./codexMonitor');
const { DshMonitor } = require('./dshMonitor');
const { ClaudeCodeMonitor } = require('./claudeCodeMonitor');

class MonitorManager extends EventEmitter {
  constructor(monitorConfig = {}) {
    super();
    this.monitors = {
      antigravity: new AntigravityMonitor(),
      codex: new CodexMonitor(),
      dsh: new DshMonitor(),
      claude: new ClaudeCodeMonitor(),
    };
    this.states = {
      antigravity: 'idle',
      codex: 'idle',
      dsh: 'idle',
      claude: 'idle',
    };

    for (const [key, mon] of Object.entries(this.monitors)) {
      mon.on('status', (evt) => {
        this.states[key] = evt.stillWorking ? 'working' : evt.state === 'completed' ? 'idle' : evt.state;
        this.emit('status', {
          ...evt,
          activeTools: this.getActiveTools(),
        });
      });
    }

    this.applyConfig(monitorConfig);
  }

  applyConfig(monitorConfig = {}) {
    for (const [key, mon] of Object.entries(this.monitors)) {
      const enabled = monitorConfig[key] !== false;
      mon.setEnabled(enabled);
      if (!enabled) {
        this.states[key] = 'idle';
      }
    }
  }

  getActiveTools() {
    return Object.entries(this.states)
      .filter(([, state]) => state === 'working')
      .map(([tool]) => this.monitors[tool].label);
  }

  startAll() {
    for (const mon of Object.values(this.monitors)) {
      mon.start();
    }
  }

  stopAll() {
    for (const mon of Object.values(this.monitors)) {
      mon.stop();
    }
  }
}

module.exports = { MonitorManager };
