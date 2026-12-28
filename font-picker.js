function searchText(value) {
  return value.normalize('NFKC').toLowerCase();
}

function fontGroup(label, items) {
  const group = document.createElement('div');
  group.setAttribute('role', 'group');
  group.setAttribute('aria-label', label);
  const heading = document.createElement('div');
  heading.className = 'font-picker-group-heading';
  heading.setAttribute('aria-hidden', 'true');
  heading.textContent = label;
  group.append(heading, ...items);
  return group;
}

export function createFontPicker(panel, onSelect) {
  const input = panel.querySelector('#local-font-search');
  const toggle = panel.querySelector('.font-picker-toggle');
  const list = panel.querySelector('#local-font-options');
  const popup = list.parentElement;
  const picker = popup.parentElement;
  const empty = panel.querySelector('.font-picker-empty');
  const status = panel.querySelector('#local-font-status');
  const loadOption = { label: 'ローカルフォントを読み込む' };
  const builtIn = [...panel.querySelector('select').options].map(option => ({
    value: option.value,
    label: option.textContent,
    search: searchText(option.textContent),
  }));
  let options = builtIn;
  let loading = false;
  let query = '';
  let selected;
  let matches = [];
  let items = [];
  let activeIndex = -1;

  function setActive(index) {
    items[activeIndex]?.removeAttribute('data-active');
    activeIndex = index;
    const option = items[index];
    if (option) {
      option.setAttribute('data-active', '');
      input.setAttribute('aria-activedescendant', option.id);
      option.scrollIntoView({ block: 'nearest' });
    } else {
      input.removeAttribute('aria-activedescendant');
    }
  }

  function show(search) {
    query = search;
    const terms = searchText(query).trim().split(/\s+/);
    const fonts = options.filter(({ search }) => terms.every(term => search.includes(term)));
    const canLoad = options === builtIn && typeof window.queryLocalFonts === 'function';
    matches = canLoad ? [loadOption, ...fonts] : fonts;
    setActive(-1);
    items = matches.map((match, index) => {
      const option = document.createElement('div');
      option.id = list.id + '-' + index;
      option.dataset.index = index;
      option.setAttribute('role', 'option');
      option.setAttribute('aria-selected', String(match.value === selected.value));
      if (match === loadOption) {
        option.classList.add('font-picker-load');
        if (loading) option.setAttribute('aria-disabled', 'true');
      }
      option.textContent = match.label;
      return option;
    });
    const firstInstalled = fonts.findIndex(({ font }) => font);
    if (firstInstalled > 0) {
      list.replaceChildren(
        fontGroup('汎用フォント', items.slice(0, firstInstalled)),
        fontGroup('ローカルフォント', items.slice(firstInstalled)),
      );
    } else {
      list.replaceChildren(...items);
    }
    popup.hidden = false;
    popup.scrollTop = 0;
    empty.hidden = fonts.length !== 0;
    input.setAttribute('aria-expanded', 'true');
    toggle.setAttribute('aria-expanded', 'true');
    if (query.trim() && fonts.length === 1) setActive(canLoad ? 1 : 0);
  }

  function open() {
    if (document.activeElement === input) input.select();
    show('');
  }

  function close() {
    setActive(-1);
    popup.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    toggle.setAttribute('aria-expanded', 'false');
    input.value = selected.label;
  }

  function choose(option) {
    if (option === loadOption) {
      loadLocalFonts(true);
      return;
    }
    close();
    input.setSelectionRange(input.value.length, input.value.length);
    onSelect(option);
  }

  function closeOutsidePicker(event) {
    if (!popup.hidden && !picker.contains(event.target)) close();
  }

  function preventClosedInputFocus(event) {
    if (event.button === 0 && popup.hidden) event.preventDefault();
  }

  input.addEventListener('focus', () => {
    if (popup.hidden) show('');
    requestAnimationFrame(() => {
      const { selectionStart, selectionEnd, value } = input;
      if (document.activeElement === input && selectionStart === 0 && selectionEnd === value.length) {
        input.setSelectionRange(selectionEnd, selectionEnd);
      }
    });
  });
  input.addEventListener('mousedown', preventClosedInputFocus);
  input.addEventListener('mouseup', preventClosedInputFocus);
  input.addEventListener('click', () => {
    if (popup.hidden) open();
  });
  toggle.addEventListener('mousedown', event => event.preventDefault());
  toggle.addEventListener('click', () => {
    if (popup.hidden) open();
    else close();
  });
  picker.addEventListener('focusout', event => {
    if (!picker.contains(event.relatedTarget)) close();
  });
  document.addEventListener('pointerdown', closeOutsidePicker);
  document.addEventListener('focusin', closeOutsidePicker);
  input.addEventListener('input', () => show(input.value));
  input.addEventListener('keydown', event => {
    if (event.isComposing || event.keyCode === 229) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (popup.hidden) show('');
      if (matches.length) {
        const step = event.key === 'ArrowDown' ? 1 : -1;
        const index = activeIndex < 0 && step < 0 ? matches.length : activeIndex;
        const next = index + step;
        setActive(Math.min(matches.length - 1, Math.max(0, next)));
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      if (!popup.hidden && matches[activeIndex]) choose(matches[activeIndex]);
    } else if (event.key === 'Escape' && !popup.hidden) {
      event.preventDefault();
      close();
      input.select();
    }
  });
  list.addEventListener('mousedown', event => event.preventDefault());
  list.addEventListener('click', event => {
    const option = event.target.closest('[role="option"]');
    if (option) choose(matches[option.dataset.index]);
  });

  async function loadLocalFonts(interactive) {
    if (loading || options !== builtIn) return;
    loading = true;
    list.querySelector('.font-picker-load')?.setAttribute('aria-disabled', 'true');
    status.textContent = interactive ? '端末のフォントを取得中…' : '';
    const accessError = interactive
      ? '端末のフォントを取得できませんでした。ブラウザーの権限設定を確認してください。'
      : '';
    try {
      const fonts = await window.queryLocalFonts();
      const installed = new Map();
      for (const font of fonts) {
        const { postscriptName, fullName, family, style } = font;
        const value = 'local:' + postscriptName;
        const label = fullName || postscriptName;
        installed.set(value, { value, label, font, search: searchText([label, family, style, postscriptName].join(' ')) });
      }
      if (installed.size) {
        options = [...builtIn, ...[...installed.values()].sort((a, b) => a.label.localeCompare(b.label))];
      }
      status.textContent = installed.size ? '' : accessError;
    } catch {
      status.textContent = accessError;
    } finally {
      loading = false;
      if (!popup.hidden) show(query);
    }
  }

  async function loadGrantedLocalFonts() {
    if (typeof window.queryLocalFonts !== 'function' || !navigator.permissions) return;
    let permission;
    try {
      permission = await navigator.permissions.query({ name: 'local-fonts' });
    } catch {
      return;
    }
    if (permission.state === 'granted') await loadLocalFonts(false);
  }

  loadGrantedLocalFonts();

  return {
    setSelection(value, label) {
      selected = { value, label };
      if (popup.hidden) {
        input.value = label;
      } else {
        matches.forEach((match, index) => {
          items[index].setAttribute('aria-selected', String(match.value === value));
        });
      }
    },
  };
}
