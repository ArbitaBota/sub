'use strict';
(async function () {
  const NF = window.NFXD;
  const statusEl = document.getElementById('status');
  const formEl = document.getElementById('form');
  let settings = await NF.getSettings();
  let available = null;

  const STATUS_TEXT = {
    ok: (l) => '✓ ' + l.count + '문장',
    loading: () => '불러오는 중…',
    waiting: () => '자막 정보 대기 중',
    missing: () => '이 작품에 없음',
    nourl: () => '넷플릭스 자막 메뉴에서 이 언어를 한 번 선택해 주세요',
    image: () => '이미지 자막이라 사용할 수 없음',
    error: (l) => '오류: ' + (l.error || ''),
    none: () => ''
  };

  function render() {
    NF.renderSettingsForm(formEl, settings, async (patch) => {
      Object.assign(settings, patch);
      await NF.setSettings(patch);
      if ('lang1' in patch || 'lang2' in patch || 'lang3' in patch) setTimeout(refreshStatus, 800);
    }, {
      available,
      only: ['enabled', 'lang1', 'lang2', 'lang3', 'autoPause', 'loopCount', 'blurMode', 'furigana', 'fontSize', 'bottomOffset']
    });
  }

  async function refreshStatus() {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab || !/^https?:\/\/([^/]+\.)?netflix\.com\//.test(tab.url || '')) {
      statusEl.innerHTML = '';
      statusEl.append('넷플릭스 영상 화면에서 사용할 수 있어요.');
      render();
      return;
    }
    chrome.tabs.sendMessage(tab.id, { type: 'getStatus' }, (st) => {
      if (chrome.runtime.lastError || !st) {
        statusEl.textContent = '넷플릭스 페이지를 새로고침해 주세요 (확장프로그램 설치/업데이트 후 1번 필요).';
        render();
        return;
      }
      statusEl.innerHTML = '';
      if (!st.onWatch) {
        statusEl.textContent = '보고 싶은 작품을 재생하면 자막이 나타나요.';
      } else if (!st.tracks.length) {
        statusEl.textContent = '자막 정보를 아직 받지 못했어요. 영상이 재생 중인데도 계속 이렇다면 페이지를 새로고침(F5)해 주세요.' +
          ' [진단: 받은 데이터 ' + (st.manifestCount || 0) + '개, 작품 ' + st.movieId + ', 받은 번호 ' + ((st.knownIds || []).join(',') || '없음') + ']';
      } else {
        available = st.tracks;
        if (st.title) {
          const t = document.createElement('div');
          t.className = 'title';
          t.textContent = st.title;
          statusEl.appendChild(t);
        }
        st.lines.forEach((l, i) => {
          if (!l.lang) return;
          const row = document.createElement('div');
          row.className = 'line-status ' + l.status;
          row.textContent = (i + 1) + '번 줄 ' + NF.langName(l.lang) + ': ' + (STATUS_TEXT[l.status] || (() => l.status))(l);
          statusEl.appendChild(row);
        });
        const langs = Array.from(new Set(st.tracks.filter((t) => t.text).map((t) => t.label || t.lang)));
        const av = document.createElement('div');
        av.className = 'avail';
        av.textContent = '이 작품의 자막: ' + (langs.join(', ') || '없음');
        statusEl.appendChild(av);
      }
      render();
    });
  }

  document.getElementById('openOptions').addEventListener('click', () => chrome.runtime.openOptionsPage());
  render();
  refreshStatus();
})();
