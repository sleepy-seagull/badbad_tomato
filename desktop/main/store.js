/* 持久化：Node 下为 userData JSON 文件；浏览器 Mock 下为 localStorage */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory(require('fs'), require('path'));
  else root.Store = factory(null, null);
})(typeof self !== 'undefined' ? self : this, function (fs, path) {
  'use strict';

  const KEY = 'badbad_tomato_data_v1';

  function freshData() {
    const today = new Date();
    const pad = n => String(n).padStart(2, '0');
    return {
      config: { work: 25, break: 5, longBreak: 30, grace: 30, sessionTotal: 90, sound: true, theme: 'dark', demo: false, dnd: false },
      stats: { level: 1, consecutive: 0, reserveEntries: [], reserveExpireAt: 0, evilCount: 0, evilSlots: [] },
      daily: { date: today.getFullYear() + '-' + pad(today.getMonth() + 1) + '-' + pad(today.getDate()), completed: 0, exploded: 0 },
      history: [],
      continueEvents: [],
      recentTasks: []
    };
  }

  class BaseStore {
    load() {
      try {
        const raw = this._read();
        if (raw) return Object.assign(freshData(), JSON.parse(raw));
      } catch (e) { /* 损坏数据回退到初始状态 */ }
      return freshData();
    }
    save(data) {
      this._pending = JSON.stringify(data);
      if (!this._timer) {
        this._timer = setTimeout(() => { this._timer = null; this._flush(); }, 400);
      }
    }
    flush() { if (this._timer) { clearTimeout(this._timer); this._timer = null; } this._flush(); }
    _flush() { if (this._pending != null) this._write(this._pending); this._pending = null; }
  }

  class NodeStore extends BaseStore {
    constructor(userDataPath) {
      super();
      this.file = path.join(userDataPath, KEY + '.json');
    }
    _read() { try { return fs.readFileSync(this.file, 'utf8'); } catch (e) { return null; } }
    _write(s) { try { fs.writeFileSync(this.file, s); } catch (e) { /* 磁盘异常时静默 */ } }
    clear() { try { fs.unlinkSync(this.file); } catch (e) {} }
  }

  class LocalStore extends BaseStore {
    _read() { try { return localStorage.getItem(KEY); } catch (e) { return null; } }
    _write(s) { try { localStorage.setItem(KEY, s); } catch (e) {} }
    clear() { try { localStorage.removeItem(KEY); } catch (e) {} }
  }

  return { NodeStore, LocalStore, freshData };
});
