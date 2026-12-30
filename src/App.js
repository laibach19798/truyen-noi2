import React, { useState, useRef, useEffect, useCallback, useMemo } from 'react';
import { Play, Upload, Loader, Volume2, Sun, Moon, Zap, Sparkles, Search, Globe, BookOpen, Trash2 } from 'lucide-react';
import { loadFromUrl, loadChapter, searchStories, DEFAULT_SEARCH_ORIGIN, getCustomProxy, setCustomProxy, loadGoogleDoc, googleDocUrl, listDriveFolder, driveFolderUrl, shownChapterTitle, listLocalStories, loadLocalStory } from './sources';
import MY_STORIES from './myStories';
import Reader from './Reader';
import { chunkOfWord, toSpeech } from './readerUtils';

// Server đọc/dịch dự phòng (Hugging Face). Ưu tiên /api/tts, /api/translate chạy cùng app trên Vercel.
const EDGE_TTS_API = 'https://laibach-edge-tts-vietnamese.hf.space';
let ownBackendAvailable = true;

// fetch có giới hạn thời gian: server treo thì bỏ, không để giọng đọc đứng im mãi.
const fetchWithTimeout = async (url, init, ms) => {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: ctrl.signal });
  } finally {
    clearTimeout(timer);
  }
};
const BACKEND_TIMEOUT_MS = 30000;
// Microsoft hiện trả giọng đọc chậm ngang thời lượng âm thanh (đoạn 40 giây ≈ 30–40 giây chờ), nên hạn chờ phải dài.
const TTS_TIMEOUT_MS = 90000;

// Gọi API của chính app trước; nếu app không có backend (host tĩnh, npm start) hoặc lỗi thì dùng server dự phòng.
const callBackend = async (ownPath, fallbackPath, body, timeoutMs = BACKEND_TIMEOUT_MS) => {
  const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) };
  let ownError = null;
  if (ownBackendAvailable) {
    try {
      const res = await fetchWithTimeout(ownPath, init, timeoutMs);
      if (res.headers.get('x-truyen-tts')) {
        if (res.ok) return res;
        ownError = res;
      } else if (res.ok || res.status === 404 || res.status === 405) {
        // App không có /api (host tĩnh trả index.html, npm start): từ giờ đi thẳng server dự phòng.
        ownBackendAvailable = false;
      } else {
        // Lỗi tạm thời của Vercel (504 hết giờ, 500...) — lần sau vẫn thử server chính.
        ownError = res;
      }
    } catch (e) {}
  }
  const fallback = await fetchWithTimeout(`${EDGE_TTS_API}${fallbackPath}`, init, timeoutMs)
    .catch(e => { if (ownError) return ownError; throw e; });
  // Cả hai cùng lỗi thì báo lỗi của server chính.
  return fallback.ok || !ownError ? fallback : ownError;
};
const TTS_RETRIES = 3; // số lần thử lại một đoạn khi lỗi mạng / Microsoft từ chối
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
// Đoạn ngắn thì Microsoft trả nhanh hơn (thời gian chờ tỉ lệ với độ dài), nên bấm nghe là có tiếng sớm hơn.
const MAX_CHUNK_SIZE = 350;
const SKIP_SECONDS = 15; // số giây mỗi lần bấm tua
const PREFETCH_CHUNKS = 5; // tải sẵn 5 đoạn kế tiếp
const PREFETCH_PARALLEL = 3; // số đoạn tải cùng lúc
const TRANSLATE_BATCH_SIZE = 1500;
const MAX_PARALLEL_TRANSLATES = 3;
const LIBRARY_KEY = 'library_v1';
// 0,05 giây im lặng (WAV hợp lệ) — dùng để "mở khoá" âm thanh trên iPhone.
const SILENT_WAV = 'data:audio/wav;base64,UklGRrQBAABXQVZFZm10IBAAAAABAAEAQB8AAEAfAAABAAgAZGF0YZABAACAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICAgICA';
const MAX_LIBRARY = 30;

// Văn bản đã là tiếng Việt (nhiều dấu, không có chữ Hán) thì không cần dịch.
const needsTranslation = (text) => {
  if (!text) return false;
  const sample = text.slice(0, 3000);
  if (/[\u4e00-\u9fff]/.test(sample)) return true;
  const viChars = (sample.match(/[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệỉịọỏốồổỗộớờởỡợụủứừửữựỳỵỷỹ]/gi) || []).length;
  return viChars / sample.length < 0.02;
};

// Lưu tủ truyện; nếu vượt dung lượng localStorage thì bỏ bớt truyện cũ nhất.
const saveLibrary = (entries) => {
  for (let n = entries.length; n > 0; n--) {
    try { localStorage.setItem(LIBRARY_KEY, JSON.stringify(entries.slice(0, n))); return; } catch (e) {}
  }
};

const readLibrary = () => {
  try { return JSON.parse(localStorage.getItem(LIBRARY_KEY) || '[]'); } catch (e) { return []; }
};

// Tên chương để hiện. `title` là tên trong danh sách (tên tệp trên Drive), dùng để so khi cập nhật chương;
// `shownTitle` chỉ có khi tài liệu mở ra thấy ghi một tên khác.
const titleOf = (chapter) => chapter?.shownTitle || chapter?.title || '';

export default function StoryListenerApp() {
  const [chapters, setChapters] = useState([]);
  const [currentChapterIndex, setCurrentChapterIndex] = useState(0);
  const [isPlaying, setIsPlaying] = useState(false);
  const [webUrl, setWebUrl] = useState('');
  const [isLoadingWeb, setIsLoadingWeb] = useState(false);
  const [loadingDocId, setLoadingDocId] = useState(null);
  const [, setIsRefreshingDoc] = useState(false);
  const [notice, setNotice] = useState('');
  const [speechRate, setSpeechRate] = useState(1);
  const [voiceGender, setVoiceGender] = useState('female');
  const [isLoadingFile, setIsLoadingFile] = useState(false);
  const [errorMsg, setErrorMsg] = useState('');
  
  const [darkMode, setDarkMode] = useState(true);
  const [currentWordIndex, setCurrentWordIndex] = useState(-1);
  const [autoNext, setAutoNext] = useState(true);
  const [autoScroll, setAutoScroll] = useState(true);
  
  const [ttsMode, setTtsMode] = useState('edge');
  const [isLoadingAudio, setIsLoadingAudio] = useState(false);
  const [currentChunkIndex, setCurrentChunkIndex] = useState(0);
  
  const [autoTranslate, setAutoTranslate] = useState(true);
  const [translateEngine, setTranslateEngine] = useState('groq');
  const [translatedChapter, setTranslatedChapter] = useState('');
  const [translationProgress, setTranslationProgress] = useState(0);
  const [isTranslating, setIsTranslating] = useState(false);

  // Truyện lấy từ web
  const [story, setStory] = useState(null);
  const [isLoadingChapter, setIsLoadingChapter] = useState(false);
  const [loadProgress, setLoadProgress] = useState('');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState(null);
  const [isSearching, setIsSearching] = useState(false);
  const [searchOrigin, setSearchOrigin] = useState(() => localStorage.getItem('searchOrigin') || DEFAULT_SEARCH_ORIGIN);
  const [customProxy, setCustomProxyState] = useState(getCustomProxy);
  const [showSourceSettings, setShowSourceSettings] = useState(false);
  const [library, setLibrary] = useState(readLibrary);
  const [localStories, setLocalStories] = useState([]);

  // REFS
  const audioRef = useRef(null);
  const nextAudioRef = useRef(null); // 🆕 Audio thứ 2 để preload
  const utteranceRef = useRef(null);
  const fileInputRef = useRef(null);
  const wakeLockRef = useRef(null); // 🆕 Wake Lock
  const silentAudioRef = useRef(null); // 🆕 Audio im lặng giữ session
  
  const currentChapterIndexRef = useRef(0);
  const currentChunkIndexRef = useRef(0);
  const currentWordIndexRef = useRef(-1);
  const skipAudioRef = useRef(null);
  const autoNextRef = useRef(true);
  const chaptersRef = useRef([]);
  const ttsModeRef = useRef('edge');
  const isPlayingRef = useRef(false);
  
  const audioCacheRef = useRef(new Map());
  const audioPendingRef = useRef(new Map()); // đoạn đang tải dở: key → Promise<url>
  const audioRetryRef = useRef(0); // số lần phát lại liên tiếp khi trình phát báo lỗi
  const playGenRef = useRef(0); // tăng mỗi lần phát / dừng: yêu cầu cũ về muộn thì bỏ qua
  const chunksCacheRef = useRef(new Map());
  const translateCacheRef = useRef(new Map());
  
  const currentChunkWordsRef = useRef([]);
  const currentChunkWordOffsetRef = useRef(0);
  const animationFrameRef = useRef(null);
  const translatingChapterRef = useRef(-1);
  const storyRef = useRef(null);

  useEffect(() => { currentChapterIndexRef.current = currentChapterIndex; }, [currentChapterIndex]);
  useEffect(() => { currentChunkIndexRef.current = currentChunkIndex; }, [currentChunkIndex]);
  useEffect(() => { currentWordIndexRef.current = currentWordIndex; }, [currentWordIndex]);
  useEffect(() => { autoNextRef.current = autoNext; }, [autoNext]);
  useEffect(() => { chaptersRef.current = chapters; }, [chapters]);
  useEffect(() => { ttsModeRef.current = ttsMode; }, [ttsMode]);

  // Mở truyện là "đánh thức" server đọc ngay (server nghỉ lâu thì lần gọi đầu mất 10–30 giây),
  // để lúc bấm nghe đoạn đầu không phải chờ. Tối đa 1 lần / 4 phút.
  const lastWarmRef = useRef(0);
  useEffect(() => {
    if (!story || ttsMode !== 'edge' || Date.now() - lastWarmRef.current < 4 * 60 * 1000) return;
    lastWarmRef.current = Date.now();
    callBackend('/api/tts', '/tts', { text: 'Xin chào', voice: 'female', rate: '+0%' }).catch(() => {});
  }, [story, ttsMode]);
  useEffect(() => { isPlayingRef.current = isPlaying; }, [isPlaying]);
  useEffect(() => { storyRef.current = story; }, [story]);

  const theme = darkMode ? {
    bg: 'bg-gradient-to-br from-slate-900 via-purple-950 to-slate-900',
    card: 'bg-slate-800/60 backdrop-blur-xl border-slate-700/50',
    text: 'text-slate-100', textMuted: 'text-slate-400', accent: 'text-amber-400',
    border: 'border-slate-700/50',
    input: 'bg-slate-900/50 border-slate-700 text-slate-100 placeholder-slate-500',
    button: 'bg-slate-700/50 hover:bg-slate-600/50 text-slate-100',
    buttonPrimary: 'bg-gradient-to-r from-amber-500 to-orange-600 hover:from-amber-600 hover:to-orange-700 text-white',
    highlight: 'bg-amber-400/40 text-amber-100', read: 'text-slate-500',
    chapterActive: 'bg-amber-500/20 text-amber-300 border-l-4 border-amber-400',
    textBg: 'bg-slate-900/50', translateBadge: 'bg-purple-500/20 text-purple-300 border-purple-500/50',
  } : {
    bg: 'bg-gradient-to-br from-amber-50 via-orange-50 to-rose-50',
    card: 'bg-white/80 backdrop-blur-xl border-amber-200/50 shadow-lg shadow-amber-100/50',
    text: 'text-slate-900', textMuted: 'text-slate-600', accent: 'text-orange-600',
    border: 'border-amber-200/50',
    input: 'bg-white border-amber-200 text-slate-900 placeholder-slate-400',
    button: 'bg-amber-100 hover:bg-amber-200 text-slate-800',
    buttonPrimary: 'bg-gradient-to-r from-orange-500 to-rose-500 hover:from-orange-600 hover:to-rose-600 text-white',
    highlight: 'bg-orange-300 text-orange-900', read: 'text-slate-400',
    chapterActive: 'bg-orange-100 text-orange-700 border-l-4 border-orange-500',
    textBg: 'bg-amber-50/50', translateBadge: 'bg-purple-100 text-purple-700 border-purple-300',
  };

  useEffect(() => {
    const sd = localStorage.getItem('darkMode');
    if (sd !== null) setDarkMode(sd === 'true');
    const st = localStorage.getItem('ttsMode');
    if (st) setTtsMode(st);
    const str = localStorage.getItem('autoTranslate');
    if (str !== null) setAutoTranslate(str === 'true');
    const se = localStorage.getItem('translateEngine');
    if (se) setTranslateEngine(se);
  }, []);
  
  useEffect(() => { localStorage.setItem('darkMode', darkMode); }, [darkMode]);
  useEffect(() => { localStorage.setItem('ttsMode', ttsMode); }, [ttsMode]);
  useEffect(() => { localStorage.setItem('autoTranslate', autoTranslate); }, [autoTranslate]);
  useEffect(() => { localStorage.setItem('translateEngine', translateEngine); }, [translateEngine]);

  useEffect(() => {
    if (!window.JSZip) {
      const script = document.createElement('script');
      script.src = 'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js';
      script.async = true;
      document.body.appendChild(script);
    }
  }, []);

  // ============ 🆕 WAKE LOCK - GIỮ MÀN HÌNH KHÔNG TẮT JS ============
  const requestWakeLock = useCallback(async () => {
    try {
      if ('wakeLock' in navigator) {
        wakeLockRef.current = await navigator.wakeLock.request('screen');
        console.log('Wake Lock active');
      }
    } catch (e) {
      console.log('Wake Lock error:', e);
    }
  }, []);

  const releaseWakeLock = useCallback(async () => {
    try {
      if (wakeLockRef.current) {
        await wakeLockRef.current.release();
        wakeLockRef.current = null;
      }
    } catch (e) {}
  }, []);

  // Re-acquire wake lock khi visibility thay đổi
  useEffect(() => {
    const handleVisibilityChange = async () => {
      if (document.visibilityState === 'visible' && isPlayingRef.current) {
        await requestWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => document.removeEventListener('visibilitychange', handleVisibilityChange);
  }, [requestWakeLock]);

  // ============ 🆕 MEDIA SESSION - ĐIỀU KHIỂN TRÊN MÀN HÌNH KHÓA ============
  const setupMediaSession = useCallback((chapterTitle, chapterNum, totalChapters) => {
    if (!('mediaSession' in navigator)) return;
    
    navigator.mediaSession.metadata = new window.MediaMetadata({
      title: chapterTitle || 'Đang đọc truyện',
      artist: `Chương ${chapterNum}/${totalChapters}`,
      album: 'Truyện Nói',
      artwork: [
        { src: 'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512"><rect width="512" height="512" fill="%23f59e0b"/><text x="256" y="300" font-size="200" text-anchor="middle" fill="white">📖</text></svg>', sizes: '512x512', type: 'image/svg+xml' }
      ]
    });
    
    navigator.mediaSession.setActionHandler('play', () => {
      if (!isPlayingRef.current) togglePlayRef.current?.();
    });
    navigator.mediaSession.setActionHandler('pause', () => {
      if (isPlayingRef.current) togglePlayRef.current?.();
    });
    navigator.mediaSession.setActionHandler('previoustrack', () => {
      prevChapterRef.current?.();
    });
    navigator.mediaSession.setActionHandler('nexttrack', () => {
      nextChapterRef.current?.();
    });
    // Tua từ màn hình khoá / tai nghe.
    try {
      navigator.mediaSession.setActionHandler('seekbackward', () => skipAudioRef.current?.(-SKIP_SECONDS));
      navigator.mediaSession.setActionHandler('seekforward', () => skipAudioRef.current?.(SKIP_SECONDS));
    } catch (e) { /* trình duyệt không hỗ trợ */ }
  }, []);

  // Refs cho media session callbacks
  const togglePlayRef = useRef(null);
  const prevChapterRef = useRef(null);
  const nextChapterRef = useRef(null);

  // ============ 🆕 SILENT AUDIO - GIỮ AUDIO SESSION SỐNG ============
  const createSilentAudio = useCallback(() => {
    // Tạo 1 audio im lặng loop để giữ audio context sống
    if (silentAudioRef.current) return;
    
    silentAudioRef.current = new Audio(SILENT_WAV);
    silentAudioRef.current.loop = true;
    silentAudioRef.current.volume = 0.001; // Gần như im lặng
  }, []);

  // ============ TRANSLATION ============
  const splitForTranslation = (text, maxSize = TRANSLATE_BATCH_SIZE) => {
    if (!text) return [];
    const paragraphs = text.split(/\n+/).filter(p => p.trim());
    const batches = [];
    let cur = '';
    for (const para of paragraphs) {
      if ((cur + para).length > maxSize && cur) {
        batches.push(cur.trim());
        cur = para;
      } else {
        cur += (cur ? '\n\n' : '') + para;
      }
    }
    if (cur.trim()) batches.push(cur.trim());
    return batches;
  };

  const translateSingleBatch = async (text, engine = 'groq') => {
    const cacheKey = `${engine}_${text.substring(0, 100)}_${text.length}`;
    if (translateCacheRef.current.has(cacheKey)) {
      return translateCacheRef.current.get(cacheKey);
    }
    try {
      const endpoint = engine === 'groq' ? '/translate' : '/translate-google';
      const response = await callBackend('/api/translate', endpoint, { text, engine });
      if (!response.ok) throw new Error('Translation failed');
      const data = await response.json();
      const translated = data.translated || text;
      translateCacheRef.current.set(cacheKey, translated);
      try {
        const stored = JSON.parse(localStorage.getItem('translate_cache') || '{}');
        stored[cacheKey] = translated;
        const keys = Object.keys(stored);
        if (keys.length > 100) delete stored[keys[0]];
        localStorage.setItem('translate_cache', JSON.stringify(stored));
      } catch (e) {}
      return translated;
    } catch (error) {
      if (engine === 'groq') return translateSingleBatch(text, 'google');
      return text;
    }
  };

  const translateFullChapter = async (chapterText, chapterIdx) => {
    if (!chapterText) return '';
    translatingChapterRef.current = chapterIdx;
    setIsTranslating(true);
    setTranslationProgress(0);
    
    const batches = splitForTranslation(chapterText);
    const totalBatches = batches.length;
    const results = new Array(totalBatches);
    let completed = 0;
    
    const updateProgress = () => {
      setTranslationProgress(Math.round((completed / totalBatches) * 100));
      const partial = results.map((r, i) => r || `[Đang dịch đoạn ${i + 1}...]`).join('\n\n');
      setTranslatedChapter(partial);
    };
    
    const translateBatch = async (batchText, idx) => {
      try {
        const translated = await translateSingleBatch(batchText, translateEngine);
        results[idx] = translated;
        completed++;
        if (translatingChapterRef.current === chapterIdx) updateProgress();
      } catch (e) {
        results[idx] = batchText;
        completed++;
        updateProgress();
      }
    };
    
    for (let i = 0; i < batches.length; i += MAX_PARALLEL_TRANSLATES) {
      if (translatingChapterRef.current !== chapterIdx) return null;
      const group = batches.slice(i, i + MAX_PARALLEL_TRANSLATES);
      await Promise.all(group.map((batch, gIdx) => translateBatch(batch, i + gIdx)));
    }
    
    if (translatingChapterRef.current === chapterIdx) {
      setIsTranslating(false);
      setTranslationProgress(100);
      const finalText = results.join('\n\n');
      setTranslatedChapter(finalText);
      return finalText;
    }
    return null;
  };

  const currentChapterContent = chapters[currentChapterIndex]?.content;
  const currentChapterUrl = chapters[currentChapterIndex]?.url;

  useEffect(() => {
    if (!autoTranslate || chapters.length === 0 || !needsTranslation(currentChapterContent)) {
      translatingChapterRef.current = -1;
      setIsTranslating(false);
      setTranslatedChapter('');
      return;
    }
    const chapter = chapters[currentChapterIndex];
    if (!chapter) return;
    
    const fullCacheKey = `chapter_${chapter.url || currentChapterIndex}_${translateEngine}_${chapter.title}`;
    const cached = translateCacheRef.current.get(fullCacheKey);
    if (cached) { setTranslatedChapter(cached); return; }
    
    try {
      const stored = JSON.parse(localStorage.getItem('translate_cache') || '{}');
      if (stored[fullCacheKey]) {
        translateCacheRef.current.set(fullCacheKey, stored[fullCacheKey]);
        setTranslatedChapter(stored[fullCacheKey]);
        return;
      }
    } catch (e) {}
    
    translateFullChapter(chapter.content, currentChapterIndex).then(result => {
      if (result) {
        translateCacheRef.current.set(fullCacheKey, result);
        try {
          const stored = JSON.parse(localStorage.getItem('translate_cache') || '{}');
          stored[fullCacheKey] = result;
          localStorage.setItem('translate_cache', JSON.stringify(stored));
        } catch (e) {}
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentChapterIndex, autoTranslate, translateEngine, currentChapterContent]);

  // ============ CHUNKS ============
  // Chia chương thành các đoạn để đọc từng đoạn một. Mỗi đoạn kèm cờ endsParagraph: false khi đoạn bị cắt giữa chừng
  // một đoạn văn dài (màn hình đọc dùng cờ này để biết chỗ nào xuống dòng, chỗ nào chỉ nối tiếp).
  const splitIntoChunkInfo = useCallback((text, maxSize = MAX_CHUNK_SIZE) => {
    if (!text) return [];
    const paragraphs = text.split(/\n+/).filter(p => p.trim());
    const chunks = [];
    const push = (t, endsParagraph) => { if (t.trim()) chunks.push({ text: t.trim(), endsParagraph }); };
    let cur = '';
    for (const para of paragraphs) {
      if (para.length > maxSize) {
        if (cur) { push(cur, true); cur = ''; }
        const sentences = para.split(/(?<=[.!?。！？])\s+/);
        for (const s of sentences) {
          if ((cur + s).length > maxSize && cur) {
            push(cur, false);
            cur = s;
          } else {
            cur += (cur ? ' ' : '') + s;
          }
        }
      } else {
        if ((cur + para).length > maxSize && cur) {
          push(cur, true);
          cur = para;
        } else {
          cur += (cur ? '\n' : '') + para;
        }
      }
    }
    push(cur, true);
    return chunks;
  }, []);

  const splitIntoChunks = useCallback((text, maxSize = MAX_CHUNK_SIZE) => (
    splitIntoChunkInfo(text, maxSize).map(c => c.text)
  ), [splitIntoChunkInfo]);

  const getChunksForChapter = useCallback((chapterIdx) => {
    const useText = (autoTranslate && translatedChapter && !isTranslating && chapterIdx === currentChapterIndex)
      ? translatedChapter
      : chaptersRef.current[chapterIdx]?.content;
    if (!useText) return [];
    const cacheKey = `${chapterIdx}_${autoTranslate ? 'tr' : 'org'}`;
    if (chunksCacheRef.current.has(cacheKey)) return chunksCacheRef.current.get(cacheKey);
    const chunks = splitIntoChunks(useText);
    chunksCacheRef.current.set(cacheKey, chunks);
    return chunks;
  }, [splitIntoChunks, autoTranslate, translatedChapter, isTranslating, currentChapterIndex]);

  const splitIntoWords = useCallback((text) => {
    return text.split(/(\s+)/).filter(w => w.length > 0);
  }, []);

  const allWordsOfChapter = useMemo(() => {
    const empty = { words: [], chunkOffsets: [], breakStarts: new Set(), softStarts: new Set() };
    if (chapters.length === 0) return empty;
    const displayText = (autoTranslate && translatedChapter) ? translatedChapter : chapters[currentChapterIndex]?.content || '';
    const allWords = [];
    const chunkOffsets = [];
    const breakStarts = new Set(); // chỉ số từ đầu của đoạn mới (đoạn trước kết thúc cuối đoạn văn)
    const softStarts = new Set(); // chỉ số từ đầu của đoạn nối tiếp giữa chừng một đoạn văn dài
    splitIntoChunkInfo(displayText).forEach((chunk, k, all) => {
      if (k > 0) (all[k - 1].endsParagraph ? breakStarts : softStarts).add(allWords.length);
      chunkOffsets.push(allWords.length);
      allWords.push(...splitIntoWords(chunk.text));
    });
    return allWords.length ? { words: allWords, chunkOffsets, breakStarts, softStarts } : empty;
  }, [currentChapterIndex, chapters, autoTranslate, translatedChapter, splitIntoChunkInfo, splitIntoWords]);

  // ============ EPUB ============
  const parseEpub = async (file) => {
    let attempts = 0;
    while (!window.JSZip && attempts < 50) {
      await new Promise(r => setTimeout(r, 100));
      attempts++;
    }
    if (!window.JSZip) throw new Error('Không tải được EPUB');
    const zip = await window.JSZip.loadAsync(file);
    const containerFile = zip.file('META-INF/container.xml');
    let opfPath = '';
    if (containerFile) {
      const xml = await containerFile.async('text');
      const m = xml.match(/full-path="([^"]+)"/);
      if (m) opfPath = m[1];
    }
    const opfDir = opfPath.includes('/') ? opfPath.substring(0, opfPath.lastIndexOf('/') + 1) : '';
    let chapterFiles = [];
    if (opfPath) {
      const opfFile = zip.file(opfPath);
      if (opfFile) {
        const opf = await opfFile.async('text');
        const items = {};
        const itemRe = /<item[^>]+id="([^"]+)"[^>]+href="([^"]+)"[^>]*media-type="application\/xhtml\+xml"/g;
        let im;
        while ((im = itemRe.exec(opf)) !== null) items[im[1]] = im[2];
        const spineRe = /<itemref[^>]+idref="([^"]+)"/g;
        let sm;
        while ((sm = spineRe.exec(opf)) !== null) {
          if (items[sm[1]]) chapterFiles.push(opfDir + items[sm[1]]);
        }
      }
    }
    if (chapterFiles.length === 0) {
      zip.forEach((path, f) => {
        if (!f.dir && /\.(x?html?|xhtml)$/i.test(path)) chapterFiles.push(path);
      });
      chapterFiles.sort();
    }
    const result = [];
    for (let i = 0; i < chapterFiles.length; i++) {
      const cf = zip.file(chapterFiles[i]);
      if (!cf) continue;
      const html = await cf.async('text');
      const doc = new DOMParser().parseFromString(html, 'text/html');
      doc.querySelectorAll('script, style').forEach(el => el.remove());
      let title = doc.querySelector('h1, h2, h3, title')?.textContent?.trim() || '';
      if (!title) title = `Chương ${i + 1}`;
      const text = doc.body?.innerText || '';
      const clean = text.replace(/\n{3,}/g, '\n\n').trim();
      if (clean.length < 50) continue;
      result.push({ title: title.substring(0, 100), content: clean });
    }
    return result;
  };

  const handleFileUpload = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setIsLoadingFile(true);
    setErrorMsg('');
    audioCacheRef.current.clear();
    chunksCacheRef.current.clear();
    try {
      let newChapters = [];
      const fn = file.name.toLowerCase();
      if (fn.endsWith('.epub')) {
        newChapters = await parseEpub(file);
        if (newChapters.length === 0) throw new Error('EPUB rỗng');
      } else if (fn.endsWith('.html') || fn.endsWith('.htm')) {
        const text = await file.text();
        const doc = new DOMParser().parseFromString(text, 'text/html');
        doc.querySelectorAll('script, style').forEach(el => el.remove());
        newChapters = parseTextFile(doc.body?.innerText || '');
      } else {
        const text = await readFileAsText(file);
        newChapters = parseTextFile(text);
      }
      if (newChapters.length === 0) throw new Error('Không có nội dung');
      setStory(null);
      setChapters(newChapters);
      setCurrentChapterIndex(0);
      setCurrentChunkIndex(0);
      setCurrentWordIndex(-1);
      setTranslatedChapter('');
    } catch (error) {
      setErrorMsg('Lỗi: ' + error.message);
    }
    setIsLoadingFile(false);
  };

  const readFileAsText = (file) => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result);
    reader.onerror = () => reject(new Error('Không đọc được'));
    reader.readAsText(file, 'UTF-8');
  });

  const parseTextFile = (text) => {
    let arr = [];
    const re = /(?:chương|chapter|ch\.?|hồi)\s*(\d+|[ivxlcdm]+)[:\.\s]+/gi;
    const matches = [...text.matchAll(re)];
    if (matches.length > 1) {
      matches.forEach((match, index) => {
        const start = match.index;
        const end = index < matches.length - 1 ? matches[index + 1].index : text.length;
        const ct = text.substring(start, end).trim();
        const nl = ct.indexOf('\n');
        const title = nl > 0 ? ct.substring(0, nl).trim() : `Chương ${index + 1}`;
        const content = nl > 0 ? ct.substring(nl + 1).trim() : ct;
        arr.push({ title: title.substring(0, 100), content });
      });
    } else {
      const cs = 3000;
      for (let i = 0; i < text.length; i += cs) {
        arr.push({ title: `Phần ${Math.floor(i / cs) + 1}`, content: text.substring(i, i + cs) });
      }
    }
    return arr;
  };

  // ============ TRUYỆN TỪ WEB ============
  // Tải nội dung chương idx nếu chưa có. Ở chế độ "lần theo" (mở từ link chương)
  // thì thêm chương kế tiếp vào cuối danh sách khi biết link "Chương sau".
  const ensureChapterLoaded = useCallback(async (idx) => {
    const ch = chaptersRef.current[idx];
    if (!ch) return false;
    if (ch.content) return true;
    if (!ch.url) return false;
    const data = await loadChapter(ch.url);
    const list = chaptersRef.current;
    if (list[idx]?.url !== ch.url) return false; // đã đổi truyện trong lúc tải
    const updated = [...list];
    const follow = storyRef.current?.mode === 'follow';
    updated[idx] = {
      ...updated[idx],
      // Mục lục dựng tự động chỉ có "Chương N" — thay bằng tiêu đề thật khi tải xong.
      title: ((follow || updated[idx].synthetic) && data.title) || updated[idx].title,
      content: data.content,
      nextUrl: data.nextUrl,
    };
    if (storyRef.current?.mode === 'gdrive') updated[idx].shownTitle = shownChapterTitle(updated[idx].title, data.title);
    if (follow && idx === updated.length - 1 && data.nextUrl && !updated.some(c => c.url === data.nextUrl)) {
      updated.push({ title: `Chương tiếp theo (${idx + 2})`, url: data.nextUrl });
    }
    chaptersRef.current = updated;
    setChapters(updated);
    return true;
  }, []);

  // Tải chương đang xem, rồi tải trước chương sau để chuyển chương liền mạch.
  useEffect(() => {
    if (!currentChapterUrl) { setIsLoadingChapter(false); return; }
    let cancelled = false;
    if (currentChapterContent) {
      setIsLoadingChapter(false);
      ensureChapterLoaded(currentChapterIndex + 1).catch(() => {});
    } else {
      setIsLoadingChapter(true);
      ensureChapterLoaded(currentChapterIndex)
        .catch(e => { if (!cancelled) setErrorMsg('Không tải được chương: ' + e.message); })
        .finally(() => { if (!cancelled) setIsLoadingChapter(false); });
    }
    return () => { cancelled = true; };
  }, [currentChapterIndex, currentChapterUrl, currentChapterContent, ensureChapterLoaded]);

  const resetPlayback = () => {
    audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
    audioCacheRef.current.clear();
    chunksCacheRef.current.clear();
    setTranslatedChapter('');
    setCurrentChunkIndex(0);
    setCurrentWordIndex(-1);
  };

  const openStory = (storyInfo, chapterList, startIndex = 0) => {
    stopAllAudioRef.current?.();
    resetPlayback();
    const list = [...chapterList];
    const last = list[list.length - 1];
    if (storyInfo.mode === 'follow' && last?.nextUrl && !list.some(c => c.url === last.nextUrl)) {
      list.push({ title: `Chương tiếp theo (${list.length + 1})`, url: last.nextUrl });
    }
    const idx = Math.min(Math.max(startIndex, 0), list.length - 1);
    storyRef.current = storyInfo;
    chaptersRef.current = list;
    setStory(storyInfo);
    setChapters(list);
    setCurrentChapterIndex(idx);
    setSearchResults(null);
    setErrorMsg('');
  };

  const openUrl = async (url) => {
    if (!url?.trim()) return;
    setIsLoadingWeb(true);
    setErrorMsg('');
    setLoadProgress('Đang tải trang...');
    try {
      const { story: info, chapters: list } = await loadFromUrl(url, { onProgress: setLoadProgress });
      const saved = library.find(e => e.sourceUrl === info.sourceUrl);
      openStory(info, list, saved?.lastIndex || 0);
      setWebUrl('');
    } catch (error) {
      setErrorMsg(error.message || 'Không tải được URL');
    }
    setLoadProgress('');
    setIsLoadingWeb(false);
  };

  // Mở truyện của tôi từ Google Docs; luôn tải bản mới nhất nên chương vừa viết thêm sẽ có ngay.
  const openGoogleDoc = async (doc, startIndex) => {
    const sourceUrl = googleDocUrl(doc.id);
    setLoadingDocId(doc.id);
    setErrorMsg('');
    try {
      const list = await loadGoogleDoc(doc.id);
      const saved = library.find(e => e.sourceUrl === sourceUrl);
      openStory(
        { title: doc.title, author: '', cover: '', description: doc.description || '', sourceUrl, mode: 'gdoc', site: 'Google Docs', docId: doc.id },
        list,
        startIndex ?? saved?.lastIndex ?? 0,
      );
    } catch (error) {
      setErrorMsg(`Không tải được "${doc.title}": ${error.message}`);
    }
    setLoadingDocId(null);
  };

  // Mở truyện của tôi từ một thư mục Google Drive (mỗi chương là một Google Docs). Danh sách chương luôn lấy mới,
  // nội dung từng chương chỉ tải khi nghe tới.
  const openDriveFolder = async (doc, startIndex) => {
    const sourceUrl = driveFolderUrl(doc.folderId);
    setLoadingDocId(doc.folderId);
    setErrorMsg('');
    try {
      const list = await listDriveFolder(doc.folderId);
      const saved = library.find(e => e.sourceUrl === sourceUrl);
      openStory(
        { title: doc.title, author: '', cover: '', description: doc.description || '', sourceUrl, mode: 'gdrive', site: 'Google Drive', folderId: doc.folderId },
        list,
        startIndex ?? saved?.lastIndex ?? 0,
      );
    } catch (error) {
      setErrorMsg(`Không tải được "${doc.title}": ${error.message}`);
    }
    setLoadingDocId(null);
  };

  // Tải lại truyện Google Docs / thư mục Google Drive đang nghe mà không tải lại trang: thêm chương mới, cập nhật chương đã sửa,
  // giữ nguyên chương đang nghe (chương đang phát giữ nội dung cũ để không bị nhảy giữa chừng).
  // Trả về số chương mới, hoặc -1 nếu không tải được.
  const refreshGoogleDoc = useCallback(async ({ quiet = false } = {}) => {
    const info = storyRef.current;
    const isDrive = info?.mode === 'gdrive';
    if (!(isDrive ? info.folderId : info?.mode === 'gdoc' && info.docId)) return -1;
    setIsRefreshingDoc(true);
    if (!quiet) { setErrorMsg(''); setNotice(''); }
    try {
      const fresh = isDrive ? await listDriveFolder(info.folderId) : await loadGoogleDoc(info.docId);
      if (storyRef.current?.sourceUrl !== info.sourceUrl) return -1; // đã đổi truyện trong lúc tải
      const old = chaptersRef.current;
      const playingIdx = isPlayingRef.current ? currentChapterIndexRef.current : -1;
      // Thư mục Drive: chương đã tải giữ nguyên nội dung (khớp theo link); Google Docs đơn: thay bằng bản mới.
      const oldByUrl = isDrive ? new Map(old.map(c => [c.url, c])) : null;
      const updated = fresh.map((c, i) => (isDrive
        ? { ...oldByUrl.get(c.url), ...c }
        : (i === playingIdx && old[i] ? old[i] : c)));
      const changed = new Set(updated.map((c, i) => i).filter(i => !old[i]
        || (isDrive ? old[i].url !== updated[i].url : old[i].content !== updated[i].content)
        || old[i].title !== updated[i].title));
      // Chèn chương vào giữa làm lệch số thứ tự: đi theo chương đang nghe.
      const curUrl = isDrive ? old[currentChapterIndexRef.current]?.url : null;
      const movedTo = curUrl ? updated.findIndex(c => c.url === curUrl) : -1;
      if (movedTo >= 0 && movedTo !== currentChapterIndexRef.current) setCurrentChapterIndex(movedTo);
      // Bỏ âm thanh / đoạn đã tách của các chương bị sửa.
      for (const cache of [audioCacheRef.current, chunksCacheRef.current]) {
        for (const key of [...cache.keys()]) {
          if (changed.has(Number(key.split('_')[0]))) {
            if (cache === audioCacheRef.current) URL.revokeObjectURL(cache.get(key));
            cache.delete(key);
          }
        }
      }
      chaptersRef.current = updated;
      setChapters(updated);
      if (currentChapterIndexRef.current >= updated.length) setCurrentChapterIndex(updated.length - 1);
      const added = Math.max(0, fresh.length - old.length);
      const edited = [...changed].filter(i => i < old.length).length;
      if (!quiet) {
        setNotice(added || edited
          ? [added && `thêm ${added} chương mới`, edited && `cập nhật ${edited} chương`].filter(Boolean).join(', ').replace(/^./, m => m.toUpperCase())
          : 'Chưa có chương mới');
      }
      return added;
    } catch (error) {
      if (!quiet) setErrorMsg('Không cập nhật được: ' + error.message);
      return -1;
    } finally {
      setIsRefreshingDoc(false);
    }
  }, []);
  const refreshGoogleDocRef = useRef(refreshGoogleDoc);
  useEffect(() => { refreshGoogleDocRef.current = refreshGoogleDoc; }, [refreshGoogleDoc]);

  // Tự kiểm tra chương mới khi đang mở truyện Google Docs / Drive: mỗi 3 phút, và ngay khi quay lại tab.
  const liveStoryUrl = (story?.mode === 'gdoc' || story?.mode === 'gdrive') ? story.sourceUrl : '';
  useEffect(() => {
    if (!liveStoryUrl) return;
    const check = () => {
      if (document.visibilityState !== 'visible') return;
      refreshGoogleDocRef.current({ quiet: true }).then(added => {
        if (added > 0) setNotice(`Có ${added} chương mới`);
      });
    };
    const timer = setInterval(check, 3 * 60 * 1000);
    document.addEventListener('visibilitychange', check);
    return () => { clearInterval(timer); document.removeEventListener('visibilitychange', check); };
  }, [liveStoryUrl]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(''), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  // Truyện viết sẵn trong app (public/truyen), hiện chung mục "Truyện của tôi".
  useEffect(() => {
    listLocalStories().then(setLocalStories).catch(() => {});
  }, []);

  const openLocalStory = async (entry) => {
    setLoadingDocId(`local:${entry.slug}`);
    setErrorMsg('');
    try {
      const { story: info, chapters: list } = await loadLocalStory(entry);
      const saved = library.find(e => e.sourceUrl === info.sourceUrl);
      openStory(info, list, saved?.lastIndex || 0);
    } catch (error) {
      setErrorMsg(`Không mở được "${entry.title}": ${error.message}`);
    }
    setLoadingDocId(null);
  };

  const openLibraryEntry = (entry) => {
    const { chapters: list, lastIndex, lastTitle, updatedAt, ...info } = entry;
    // Truyện Google Docs không lưu nội dung trong tủ truyện — tải lại tài liệu.
    if (info.mode === 'gdoc') {
      openGoogleDoc({ id: info.docId, title: info.title, description: info.description }, lastIndex);
      return;
    }
    if (info.mode === 'gdrive') {
      openDriveFolder({ folderId: info.folderId, title: info.title, description: info.description }, lastIndex);
      return;
    }
    openStory(info, list, lastIndex);
    // Truyện sáng tác: lấy mục lục mới nhất (có thể vừa thêm chương).
    if (info.mode === 'local' && info.slug) {
      loadLocalStory(info).then(({ chapters: fresh }) => {
        if (storyRef.current?.sourceUrl !== info.sourceUrl || fresh.length <= chaptersRef.current.length) return;
        const updated = [...chaptersRef.current, ...fresh.slice(chaptersRef.current.length)];
        chaptersRef.current = updated;
        setChapters(updated);
      }).catch(() => {});
    }
    // Cập nhật mục lục ở nền để thấy chương mới.
    if (info.mode === 'index') {
      loadFromUrl(info.sourceUrl).then(({ chapters: fresh }) => {
        if (storyRef.current?.sourceUrl !== info.sourceUrl || fresh.length <= chaptersRef.current.length) return;
        const updated = [...chaptersRef.current, ...fresh.slice(chaptersRef.current.length)];
        chaptersRef.current = updated;
        setChapters(updated);
      }).catch(() => {});
    }
  };

  const removeLibraryEntry = (sourceUrl) => {
    setLibrary(prev => {
      const next = prev.filter(e => e.sourceUrl !== sourceUrl);
      saveLibrary(next);
      return next;
    });
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) return;
    setIsSearching(true);
    setErrorMsg('');
    try {
      setSearchResults(await searchStories(searchQuery.trim(), searchOrigin));
    } catch (error) {
      setErrorMsg('Tìm kiếm thất bại: ' + error.message);
    }
    setIsSearching(false);
  };

  // Lưu tiến độ nghe vào tủ truyện.
  const chapterCount = chapters.length;
  const currentTitle = titleOf(chapters[currentChapterIndex]);
  useEffect(() => {
    if (!story) return;
    const list = chaptersRef.current;
    const entry = {
      ...story,
      chapters: list.map(({ title, url, synthetic }) => (synthetic ? { title, url, synthetic } : { title, url })),
      lastIndex: currentChapterIndex,
      lastTitle: titleOf(list[currentChapterIndex]),
      updatedAt: Date.now(),
    };
    setLibrary(prev => {
      const next = [entry, ...prev.filter(e => e.sourceUrl !== story.sourceUrl)].slice(0, MAX_LIBRARY);
      saveLibrary(next);
      return next;
    });
  }, [story, currentChapterIndex, chapterCount, currentTitle]);

  useEffect(() => { try { localStorage.setItem('searchOrigin', searchOrigin); } catch (e) {} }, [searchOrigin]);

  // ============ TTS ============
  const fetchChunkAudio = useCallback(async (chapterIdx, chunkIdx, text) => {
    const cacheKey = `${chapterIdx}_${chunkIdx}_${voiceGender}_${speechRate}_${autoTranslate ? 'tr' : 'org'}`;
    if (audioCacheRef.current.has(cacheKey)) return audioCacheRef.current.get(cacheKey);
    // Đoạn này đang được tải sẵn (prefetch) thì chờ luôn yêu cầu đó, không gọi server lần hai.
    if (audioPendingRef.current.has(cacheKey)) return audioPendingRef.current.get(cacheKey);

    const speech = toSpeech(text).trim();
    if (!speech) return SILENT_WAV; // đoạn chỉ có dấu ngắt cảnh: lặng một nhịp rồi sang đoạn sau
    const rp = Math.round((speechRate - 1) * 100);
    const rateStr = rp >= 0 ? `+${rp}%` : `${rp}%`;
    const body = { text: speech.substring(0, 5000), voice: voiceGender, rate: rateStr };

    // Một lần gọi server → Blob âm thanh, hoặc ném lỗi (lỗi 400 đánh dấu `fatal`: thử lại cũng vậy).
    const requestOnce = async () => {
      let response;
      try {
        response = await callBackend('/api/tts', '/tts', body, TTS_TIMEOUT_MS);
      } catch (e) {
        throw e.name === 'AbortError' ? new Error('Server đọc không phản hồi') : e;
      }
      if (!response.ok) {
        const detail = await response.json().then(d => d.error).catch(() => '');
        const err = new Error(`HTTP ${response.status}${detail ? ` - ${detail.slice(0, 120)}` : ''}`);
        err.fatal = response.status === 400;
        throw err;
      }
      const blob = await response.blob();
      // Âm thanh rỗng / cụt (mạng đứt giữa chừng) thì thử lại.
      if (blob.size < 1000) throw new Error('Âm thanh trả về bị rỗng');
      return blob;
    };

    const load = async () => {
      let lastError = null;
      for (let attempt = 0; attempt <= TTS_RETRIES; attempt++) {
        if (attempt > 0) await sleep(1000 * 2 ** (attempt - 1)); // 1s, 2s, 4s
        try {
          const blob = await requestOnce();
          const url = URL.createObjectURL(blob);
          audioCacheRef.current.set(cacheKey, url);
          if (audioCacheRef.current.size > 25) {
            const fk = audioCacheRef.current.keys().next().value;
            URL.revokeObjectURL(audioCacheRef.current.get(fk));
            audioCacheRef.current.delete(fk);
          }
          return url;
        } catch (e) {
          lastError = e;
          if (e.fatal) break; // văn bản lỗi: thử lại cũng vậy
        }
      }
      throw lastError || new Error('Không tải được âm thanh');
    };

    const pending = load().finally(() => audioPendingRef.current.delete(cacheKey));
    audioPendingRef.current.set(cacheKey, pending);
    return pending;
  }, [voiceGender, speechRate, autoTranslate]);

  // Tải sẵn PREFETCH_CHUNKS đoạn kế tiếp (sang cả chương sau), PREFETCH_PARALLEL đoạn cùng lúc, đoạn gần trước.
  // Microsoft giờ tạo giọng chậm ngang (hoặc chậm hơn) tốc độ nghe, tải từng đoạn một thì không kịp;
  // 3 đoạn cùng lúc đo được ~2,4 lần tốc độ nghe.
  const prefetchNextChunks = useCallback(async (chapterIdx, chunkIdx) => {
    const chunks = getChunksForChapter(chapterIdx);
    const jobs = [];
    for (let i = 1; i <= PREFETCH_CHUNKS; i++) {
      const ni = chunkIdx + i;
      if (ni < chunks.length) {
        jobs.push(() => fetchChunkAudio(chapterIdx, ni, chunks[ni]));
      } else {
        const offsetNext = ni - chunks.length;
        jobs.push(async () => {
          // Chương sau chưa tải nội dung (thư mục Drive, trang web) thì tải trước để có chữ mà đọc sẵn.
          if (!(await ensureChapterLoaded(chapterIdx + 1).catch(() => false))) return;
          const nextChapterChunks = getChunksForChapter(chapterIdx + 1);
          if (offsetNext < nextChapterChunks.length) {
            await fetchChunkAudio(chapterIdx + 1, offsetNext, nextChapterChunks[offsetNext]);
          }
        });
      }
    }
    let next = 0;
    const worker = async () => {
      while (next < jobs.length) {
        const job = jobs[next++];
        try { await job(); } catch (e) {}
      }
    };
    await Promise.all(Array.from({ length: PREFETCH_PARALLEL }, worker));
  }, [fetchChunkAudio, getChunksForChapter, ensureChapterLoaded]);

  const startWordHighlight = useCallback(() => {
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    const update = () => {
      if (!audioRef.current || audioRef.current.paused || audioRef.current.ended) return;
      const ct = audioRef.current.currentTime;
      const dur = audioRef.current.duration;
      if (!dur || isNaN(dur)) {
        animationFrameRef.current = requestAnimationFrame(update);
        return;
      }
      const progress = ct / dur;
      const cw = currentChunkWordsRef.current;
      const wo = currentChunkWordOffsetRef.current;
      if (cw.length > 0) {
        let tc = 0;
        const wc = cw.map(w => { tc += w.length; return tc; });
        const target = progress * tc;
        let li = 0;
        for (let i = 0; i < wc.length; i++) {
          if (wc[i] >= target) { li = i; break; }
        }
        setCurrentWordIndex(wo + li);
      }
      animationFrameRef.current = requestAnimationFrame(update);
    };
    animationFrameRef.current = requestAnimationFrame(update);
  }, []);

  // 🆕 Cập nhật Media Session position
  const updateMediaPosition = useCallback(() => {
    if ('mediaSession' in navigator && audioRef.current && audioRef.current.duration) {
      try {
        navigator.mediaSession.setPositionState({
          duration: audioRef.current.duration,
          playbackRate: 1,
          position: audioRef.current.currentTime
        });
      } catch (e) {}
    }
  }, []);

  const playChunk = useCallback(async (chapterIdx, chunkIdx) => {
    const chunks = getChunksForChapter(chapterIdx);
    
    if (chunkIdx >= chunks.length) {
      // Sang chương sau: phát ngay, không hẹn giờ — tắt màn hình thì điện thoại hoãn hẹn giờ rất lâu
      // (Chrome Android tới 1 phút, iPhone có khi tới lúc mở màn hình), giọng đọc sẽ đứng giữa hai chương.
      if (autoNextRef.current && chapterIdx + 1 < chaptersRef.current.length) {
        setCurrentChapterIndex(chapterIdx + 1);
        setCurrentChunkIndex(0);
        setIsLoadingAudio(true);
        ensureChapterLoaded(chapterIdx + 1)
          .then(() => playChunk(chapterIdx + 1, 0))
          .catch(e => {
            setIsLoadingAudio(false);
            setIsPlaying(false);
            setErrorMsg('Không tải được chương tiếp: ' + e.message);
          });
      } else if (autoNextRef.current && (storyRef.current?.mode === 'gdoc' || storyRef.current?.mode === 'gdrive')) {
        // Hết chương cuối của truyện Google Docs: xem tác giả đã viết thêm chưa rồi đọc tiếp.
        setIsLoadingAudio(true);
        refreshGoogleDocRef.current({ quiet: true }).then(added => {
          if (added > 0) {
            setCurrentChapterIndex(chapterIdx + 1);
            setCurrentChunkIndex(0);
            playChunk(chapterIdx + 1, 0);
          } else {
            setIsLoadingAudio(false);
            setIsPlaying(false);
            setCurrentWordIndex(-1);
            releaseWakeLock();
            setNotice('Đã nghe hết các chương hiện có');
          }
        });
      } else {
        setIsPlaying(false);
        setCurrentWordIndex(-1);
        releaseWakeLock();
      }
      return;
    }
    
    const chunkText = chunks[chunkIdx];
    if (!chunkText) { setIsPlaying(false); return; }
    
    const cw = splitIntoWords(chunkText);
    currentChunkWordsRef.current = cw;
    let offset = 0;
    for (let i = 0; i < chunkIdx; i++) offset += splitIntoWords(chunks[i]).length;
    currentChunkWordOffsetRef.current = offset;
    setCurrentChunkIndex(chunkIdx);
    
    if (ttsModeRef.current === 'edge') {
      const gen = ++playGenRef.current;
      setIsLoadingAudio(true);
      // Tải sẵn các đoạn sau ngay từ bây giờ, song song với đoạn này (đoạn đã tải / đang tải thì không gọi lại).
      prefetchNextChunks(chapterIdx, chunkIdx);
      try {
        const audioUrl = await fetchChunkAudio(chapterIdx, chunkIdx, chunkText);
        // Trong lúc chờ tải (có thể vài lần thử lại) người nghe đã dừng / tua / đổi chương: bỏ kết quả này.
        if (gen !== playGenRef.current) return;

        if (!audioRef.current) audioRef.current = new Audio();
        audioRef.current.src = audioUrl;
        audioRef.current.playbackRate = 1;
        
        audioRef.current.onloadedmetadata = () => {
          startWordHighlight();
          updateMediaPosition();
        };
        
        audioRef.current.ontimeupdate = () => {
          updateMediaPosition();
        };
        
        // 🆕 FIX: Dùng onended ổn định hơn cho background
        audioRef.current.onended = () => {
          if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
          audioRetryRef.current = 0;
          // Chuyển chunk tiếp theo - hoạt động cả khi tắt màn hình
          playChunk(chapterIdx, chunkIdx + 1);
        };

        // Trình phát báo lỗi giữa chừng (tệp âm thanh hỏng / bị xoá khỏi bộ nhớ đệm): tải lại đoạn này và phát tiếp,
        // tối đa 2 lần liên tiếp rồi mới dừng.
        audioRef.current.onerror = () => {
          if (gen !== playGenRef.current) return;
          for (const [k, u] of audioCacheRef.current) {
            if (u === audioUrl) { audioCacheRef.current.delete(k); URL.revokeObjectURL(u); }
          }
          if (audioRetryRef.current < 2) {
            audioRetryRef.current += 1;
            playChunk(chapterIdx, chunkIdx);
            return;
          }
          audioRetryRef.current = 0;
          setIsLoadingAudio(false);
          setIsPlaying(false);
          setErrorMsg('Không phát được đoạn này — bấm Play để thử lại');
        };

        await audioRef.current.play();
        if (gen !== playGenRef.current) return;
        setIsLoadingAudio(false);
        setIsPlaying(true);
        
        // 🆕 Kích hoạt Wake Lock + Media Session
        await requestWakeLock();
        setupMediaSession(
          titleOf(chaptersRef.current[chapterIdx]),
          chapterIdx + 1,
          chaptersRef.current.length
        );
        if ('mediaSession' in navigator) {
          navigator.mediaSession.playbackState = 'playing';
        }
        
      } catch (error) {
        if (gen !== playGenRef.current) return; // đã dừng / chuyển đoạn khác
        setIsLoadingAudio(false);
        setIsPlaying(false);
        console.error('Edge TTS error:', error);
        // Trình duyệt (thường là Safari trên iPhone) chặn phát vì không còn trong lúc bấm nút:
        // giọng nhanh cũng sẽ bị chặn y như vậy, nên chỉ cần bấm Play lại.
        if (error.name === 'NotAllowedError') {
          setErrorMsg('Trình duyệt chặn phát âm thanh — bấm Play lại để nghe');
          return;
        }
        setErrorMsg(`Lỗi Edge TTS (${error.message}), tạm chuyển sang giọng nhanh`);
        setTimeout(() => {
          setTtsMode('web');
          playChunkWebSpeech(chapterIdx, chunkIdx);
        }, 1000);
      }
    } else {
      playChunkWebSpeech(chapterIdx, chunkIdx);
    }
  }, [getChunksForChapter, splitIntoWords, fetchChunkAudio, startWordHighlight, prefetchNextChunks, requestWakeLock, releaseWakeLock, setupMediaSession, updateMediaPosition, ensureChapterLoaded]);

  const playChunkWebSpeech = useCallback((chapterIdx, chunkIdx) => {
    const chunks = getChunksForChapter(chapterIdx);
    if (chunkIdx >= chunks.length) {
      if (autoNextRef.current && chapterIdx + 1 < chaptersRef.current.length) {
        setCurrentChapterIndex(chapterIdx + 1);
        setCurrentChunkIndex(0);
        ensureChapterLoaded(chapterIdx + 1)
          .then(() => playChunkWebSpeech(chapterIdx + 1, 0))
          .catch(e => {
            setIsPlaying(false);
            setErrorMsg('Không tải được chương tiếp: ' + e.message);
          });
      } else if (autoNextRef.current && (storyRef.current?.mode === 'gdoc' || storyRef.current?.mode === 'gdrive')) {
        refreshGoogleDocRef.current({ quiet: true }).then(added => {
          if (added > 0) {
            setCurrentChapterIndex(chapterIdx + 1);
            setCurrentChunkIndex(0);
            playChunkWebSpeech(chapterIdx + 1, 0);
          } else {
            setIsPlaying(false);
            releaseWakeLock();
            setNotice('Đã nghe hết các chương hiện có');
          }
        });
      } else {
        setIsPlaying(false);
        releaseWakeLock();
      }
      return;
    }
    
    const chunkText = chunks[chunkIdx];
    const speech = toSpeech(chunkText);
    if (!speech.trim()) { playChunkWebSpeech(chapterIdx, chunkIdx + 1); return; } // đoạn chỉ có dấu ngắt cảnh
    const cw = splitIntoWords(chunkText);
    currentChunkWordsRef.current = cw;
    let offset = 0;
    for (let i = 0; i < chunkIdx; i++) offset += splitIntoWords(chunks[i]).length;
    currentChunkWordOffsetRef.current = offset;
    setCurrentChunkIndex(chunkIdx);
    
    if (window.speechSynthesis.speaking) window.speechSynthesis.cancel();
    
    utteranceRef.current = new SpeechSynthesisUtterance(speech);
    utteranceRef.current.lang = 'vi-VN';
    utteranceRef.current.rate = speechRate;
    utteranceRef.current.pitch = voiceGender === 'female' ? 1.1 : 0.85;
    
    const voices = window.speechSynthesis.getVoices();
    const viVoice = voices.find(v => v.lang.includes('vi')) || voices[0];
    if (viVoice) utteranceRef.current.voice = viVoice;
    
    utteranceRef.current.onboundary = (event) => {
      if (event.name === 'word' || event.name === undefined) {
        const ci = event.charIndex;
        let cc = 0, li = 0;
        for (let i = 0; i < cw.length; i++) {
          if (cc >= ci) { li = i; break; }
          cc += cw[i].length;
        }
        const gi = currentChunkWordOffsetRef.current + li;
        setCurrentWordIndex(gi);
      }
    };
    
    utteranceRef.current.onend = () => {
      if (isPlayingRef.current) playChunkWebSpeech(chapterIdx, chunkIdx + 1);
    };
    
    utteranceRef.current.onerror = () => setIsPlaying(false);
    
    window.speechSynthesis.speak(utteranceRef.current);
    setIsPlaying(true);
    requestWakeLock();
    setupMediaSession(titleOf(chaptersRef.current[chapterIdx]), chapterIdx + 1, chaptersRef.current.length);
  }, [getChunksForChapter, splitIntoWords, speechRate, voiceGender, requestWakeLock, releaseWakeLock, setupMediaSession, ensureChapterLoaded]);

  // startChunk (tuỳ chọn): bắt đầu đọc từ đoạn này thay vì đoạn đang dừng.
  const togglePlay = useCallback((startChunk) => {
    if (!chapters.length) return;
    if (isLoadingChapter || !chapters[currentChapterIndex]?.content) {
      setErrorMsg('Đang tải chương... vui lòng chờ');
      return;
    }
    if (isTranslating) {
      setErrorMsg('Đang dịch... vui lòng chờ');
      return;
    }
    
    if (isPlaying || isLoadingAudio) {
      playGenRef.current += 1; // đoạn đang tải dở về sau sẽ không tự phát
      if (ttsMode === 'edge' && audioRef.current) audioRef.current.pause();
      else window.speechSynthesis.cancel();
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      setIsPlaying(false);
      setIsLoadingAudio(false);
      releaseWakeLock();
      if ('mediaSession' in navigator) navigator.mediaSession.playbackState = 'paused';
    } else {
      // Safari trên iPhone chỉ cho phát âm thanh ngay trong lần bấm. Âm thanh Edge tải từ máy chủ
      // nên phát sau đó vài giây, vì vậy "mở khoá" trình phát ngay bây giờ bằng một đoạn im lặng;
      // các đoạn sau phát trên cùng phần tử này sẽ có tiếng.
      if (ttsMode === 'edge') {
        if (!audioRef.current) audioRef.current = new Audio();
        const audio = audioRef.current;
        audio.onended = null;
        audio.onerror = null;
        audio.onloadedmetadata = null;
        audio.src = SILENT_WAV;
        audio.play().catch(() => {});
      } else if (window.speechSynthesis) {
        window.speechSynthesis.speak(new SpeechSynthesisUtterance(''));
      }
      // 🆕 Kích hoạt silent audio khi bắt đầu (giữ session)
      createSilentAudio();
      if (silentAudioRef.current) {
        silentAudioRef.current.play().catch(() => {});
      }
      playChunk(currentChapterIndex, typeof startChunk === 'number' ? startChunk : currentChunkIndex);
    }
  }, [chapters, isLoadingChapter, isTranslating, isPlaying, isLoadingAudio, ttsMode, currentChapterIndex, currentChunkIndex, playChunk, releaseWakeLock, createSilentAudio]);

  // ============ TUA GIỌNG ĐỌC ============
  // Dừng hẳn âm thanh đang phát (gỡ sự kiện "hết đoạn") để chuyển sang đoạn khác mà không bị phát chồng.
  const detachPlayback = () => {
    const a = audioRef.current;
    if (a) { a.onended = null; a.pause(); }
    if (utteranceRef.current) { utteranceRef.current.onend = null; utteranceRef.current.onerror = null; }
    window.speechSynthesis?.cancel();
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
  };

  // Tua lùi / tiến `deltaSec` giây khi đang nghe. Edge TTS: tua trong đoạn âm thanh đang phát; quá cuối đoạn thì sang
  // đoạn sau, quá đầu đoạn thì về đoạn trước. Giọng nhanh (Web Speech) không tua theo giây được nên nhảy theo đoạn:
  // lùi về đầu đoạn đang đọc (hoặc đoạn trước nếu vừa mới bắt đầu), tiến sang đoạn sau.
  const skipAudio = (deltaSec) => {
    if (!isPlayingRef.current) return;
    const ci = currentChapterIndexRef.current;
    const k = currentChunkIndexRef.current;
    const a = audioRef.current;
    if (ttsModeRef.current === 'edge' && a && Number.isFinite(a.duration) && a.duration > 0) {
      const target = a.currentTime + deltaSec;
      if (target >= a.duration - 0.3) { detachPlayback(); playChunk(ci, k + 1); }
      else if (target < 0 && k > 0) { detachPlayback(); playChunk(ci, k - 1); }
      else { a.currentTime = Math.max(0, target); updateMediaPosition(); }
      return;
    }
    let to = k + 1;
    if (deltaSec < 0) {
      const intoChunk = currentWordIndexRef.current - currentChunkWordOffsetRef.current;
      to = (k === 0 || intoChunk > 8) ? k : k - 1;
    }
    detachPlayback();
    playChunk(ci, to);
  };
  useEffect(() => { skipAudioRef.current = skipAudio; });

  // Nhảy tới đoạn chứa từ số `word` (kéo thanh tua). Đang nghe thì phát luôn từ đó; đang dừng thì chỉ đặt vị trí,
  // bấm phát sẽ đọc từ đó. Trả về chỉ số từ đầu đoạn để màn hình đọc cuộn tới.
  const seekToWord = (word) => {
    if (!chunkOffsets.length) return null;
    const k = chunkOfWord(chunkOffsets, Math.max(0, word));
    if (isPlayingRef.current) {
      detachPlayback();
      playChunk(currentChapterIndexRef.current, k);
    } else {
      setCurrentChunkIndex(k);
      setCurrentWordIndex(chunkOffsets[k]);
    }
    return chunkOffsets[k];
  };

  const stopAllAudio = useCallback(() => {
    playGenRef.current += 1;
    if (audioRef.current) {
      audioRef.current.pause();
      audioRef.current.onended = null;
      audioRef.current.ontimeupdate = null;
      audioRef.current.src = '';
    }
    window.speechSynthesis.cancel();
    if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
    setIsPlaying(false);
    setIsLoadingAudio(false);
    setCurrentWordIndex(-1);
    releaseWakeLock();
  }, [releaseWakeLock]);

  const nextChapter = useCallback(() => {
    if (currentChapterIndexRef.current < chaptersRef.current.length - 1) {
      stopAllAudio();
      setCurrentChapterIndex(currentChapterIndexRef.current + 1);
      setCurrentChunkIndex(0);
    }
  }, [stopAllAudio]);

  const prevChapter = useCallback(() => {
    if (currentChapterIndexRef.current > 0) {
      stopAllAudio();
      setCurrentChapterIndex(currentChapterIndexRef.current - 1);
      setCurrentChunkIndex(0);
    }
  }, [stopAllAudio]);

  const stopAllAudioRef = useRef(null);
  useEffect(() => { stopAllAudioRef.current = stopAllAudio; }, [stopAllAudio]);

  // Sync refs cho Media Session
  useEffect(() => { togglePlayRef.current = togglePlay; }, [togglePlay]);
  useEffect(() => { prevChapterRef.current = prevChapter; }, [prevChapter]);
  useEffect(() => { nextChapterRef.current = nextChapter; }, [nextChapter]);

  const goToChapter = (idx) => {
    stopAllAudio();
    setCurrentChapterIndex(idx);
    setCurrentChunkIndex(0);
  };

  useEffect(() => {
    chunksCacheRef.current.clear();
  }, [currentChapterIndex]);

  useEffect(() => {
    chunksCacheRef.current.clear();
    audioCacheRef.current.clear();
  }, [translatedChapter, autoTranslate]);

  useEffect(() => {
    return () => {
      window.speechSynthesis.cancel();
      if (audioRef.current) audioRef.current.pause();
      if (silentAudioRef.current) silentAudioRef.current.pause();
      if (animationFrameRef.current) cancelAnimationFrame(animationFrameRef.current);
      audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
      releaseWakeLock();
    };
  }, [releaseWakeLock]);

  // Truyện của tôi / truyện sáng tác đã gỡ khỏi web thì không hiện trong tủ truyện nữa.
  // Truyện của tôi thì lấy tên và mô tả đang khai trong myStories.js, để đổi tên truyện là tủ truyện đổi theo.
  const myStoryOf = (e) => MY_STORIES.find(d => (e.mode === 'gdoc' && d.id === e.docId) || (e.mode === 'gdrive' && d.folderId === e.folderId));
  const visibleLibrary = library.filter(e =>
    ((e.mode !== 'gdoc' && e.mode !== 'gdrive') || myStoryOf(e)) &&
    (e.mode !== 'local' || localStories.some(s => s.slug === e.slug)))
    .map(e => { const mine = myStoryOf(e); return mine ? { ...e, title: mine.title, description: mine.description || '' } : e; });

  const currentChapter = chapters[currentChapterIndex] || {};
  const { words: chapterWords, chunkOffsets, breakStarts, softStarts } = allWordsOfChapter;
  const readerChapters = useMemo(() => chapters.map(c => ({ ...c, title: titleOf(c) })), [chapters]);

  // Đóng truyện đang mở, về trang chủ.
  const closeStory = () => {
    stopAllAudio();
    setChapters([]);
    setStory(null);
    audioCacheRef.current.forEach(url => URL.revokeObjectURL(url));
    audioCacheRef.current.clear();
    chunksCacheRef.current.clear();
    setTranslatedChapter('');
  };

  // Màn hình đọc: chữ gốc, hoặc bản dịch AI nếu đang bật dịch (truyện tiếng Trung).
  const readerNeedsTranslation = autoTranslate && needsTranslation(currentChapter.content);
  const readerText = readerNeedsTranslation ? translatedChapter : (currentChapter.content || '');
  const readerWaiting = isLoadingChapter || (readerNeedsTranslation && !translatedChapter);
  const canRefreshStory = story?.mode === 'gdoc' || story?.mode === 'gdrive';

  // Bấm phát từ màn hình đọc: nếu đoạn đang dừng không còn nằm trên màn hình (bạn đã cuộn đi chỗ khác)
  // thì đọc từ đoạn đang hiện ở đầu màn hình. `view` = { first, last }: chỉ số từ đầu / cuối đang hiện.
  const playFromView = (view) => {
    if (!isPlaying && !isLoadingAudio && view && chunkOffsets.length) {
      const cur = Math.min(currentChunkIndex, chunkOffsets.length - 1);
      const start = chunkOffsets[cur];
      const end = cur + 1 < chunkOffsets.length ? chunkOffsets[cur + 1] : Infinity;
      if (!(start <= view.last && end > view.first)) {
        const k = chunkOfWord(chunkOffsets, view.first);
        setCurrentChunkIndex(k);
        togglePlay(k);
        return;
      }
    }
    togglePlay();
  };

  return (
    <div className={`min-h-screen ${theme.bg} ${theme.text} transition-colors duration-500`} style={{fontFamily: 'system-ui, -apple-system, sans-serif'}}>
      <div className="max-w-4xl mx-auto px-4 py-6 md:py-8">
        
        <div className="flex items-center justify-between mb-6">
          <div className="flex items-center gap-3">
            <Volume2 className={`w-7 h-7 ${theme.accent}`} />
            <h1 className={`text-2xl md:text-3xl font-bold ${theme.accent}`}>Truyện Nói</h1>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setDarkMode(!darkMode)} className={`${theme.button} p-2.5 rounded-full hover:scale-110`}>
              {darkMode ? <Sun className="w-5 h-5" /> : <Moon className="w-5 h-5" />}
            </button>
          </div>
        </div>

        {chapters.length === 0 && (
        <div className={`${theme.card} border rounded-2xl p-4 mb-4`}>
          <p className={`text-xs ${theme.textMuted} mb-2`}>🎤 Giọng đọc:</p>
          <div className="flex gap-2">
            <button onClick={() => { stopAllAudio(); setTtsMode('edge'); }}
              className={`flex-1 py-3 rounded-xl flex items-center justify-center gap-2 ${ttsMode === 'edge' ? theme.buttonPrimary : theme.button}`}>
              <Sparkles className="w-4 h-4" />
              <div className="text-left">
                <div className="font-semibold text-sm">Edge TTS</div>
                <div className="text-xs opacity-80">Chạy nền tốt</div>
              </div>
            </button>
            <button onClick={() => { stopAllAudio(); setTtsMode('web'); }}
              className={`flex-1 py-3 rounded-xl flex items-center justify-center gap-2 ${ttsMode === 'web' ? theme.buttonPrimary : theme.button}`}>
              <Zap className="w-4 h-4" />
              <div className="text-left">
                <div className="font-semibold text-sm">Nhanh</div>
                <div className="text-xs opacity-80">Tức thì</div>
              </div>
            </button>
          </div>
        </div>
        )}

        {notice && (
          <div className="bg-emerald-500/20 border border-emerald-500/50 text-emerald-200 px-4 py-3 rounded-xl mb-4 break-words">
            ✅ {notice}
          </div>
        )}

        {errorMsg && (
          <div className="bg-red-500/20 border border-red-500/50 text-red-200 px-4 py-3 rounded-xl mb-4 break-words">
            ⚠️ {errorMsg}
          </div>
        )}

        {chapters.length === 0 && (
          <>
            {(MY_STORIES.length > 0 || localStories.length > 0) && (
              <div className={`${theme.card} border rounded-2xl p-5 mb-4`}>
                <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                  <BookOpen className="w-5 h-5" /> Truyện của tôi
                </h2>
                <div className="space-y-2">
                  {MY_STORIES.map((doc) => (
                    <button key={doc.folderId || doc.id} onClick={() => (doc.folderId ? openDriveFolder(doc) : openGoogleDoc(doc))} disabled={!!loadingDocId}
                      className={`w-full flex items-center gap-3 text-left p-3 rounded-xl ${theme.button} disabled:opacity-50`}>
                      {loadingDocId === (doc.folderId || doc.id)
                        ? <Loader className={`w-5 h-5 flex-shrink-0 animate-spin ${theme.accent}`} />
                        : <Play className={`w-5 h-5 flex-shrink-0 ${theme.accent}`} />}
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{doc.title}</div>
                        {doc.description && <div className={`text-xs ${theme.textMuted} truncate`}>{doc.description}</div>}
                      </div>
                    </button>
                  ))}
                  {localStories.map((s) => (
                    <button key={s.slug} onClick={() => openLocalStory(s)} disabled={!!loadingDocId}
                      className={`w-full flex items-center gap-3 text-left p-3 rounded-xl ${theme.button} disabled:opacity-50`}>
                      {loadingDocId === `local:${s.slug}`
                        ? <Loader className={`w-5 h-5 flex-shrink-0 animate-spin ${theme.accent}`} />
                        : <Play className={`w-5 h-5 flex-shrink-0 ${theme.accent}`} />}
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{s.title}</div>
                        {s.description && <div className={`text-xs ${theme.textMuted} line-clamp-2`}>{s.description}</div>}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            )}

            <div className={`${theme.card} border rounded-2xl p-5 mb-4`}>
              <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                <Search className="w-5 h-5" /> Tìm truyện
              </h2>
              <div className="flex gap-2">
                <input type="text" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Tên truyện hoặc tác giả..."
                  className={`flex-1 min-w-0 px-4 py-3 rounded-xl ${theme.input} border focus:outline-none focus:ring-2 focus:ring-amber-500`}
                  onKeyDown={(e) => e.key === 'Enter' && runSearch()} />
                <button onClick={runSearch} disabled={isSearching}
                  className={`${theme.buttonPrimary} font-semibold px-5 py-3 rounded-xl disabled:opacity-50`}>
                  {isSearching ? <Loader className="w-5 h-5 animate-spin" /> : <Search className="w-5 h-5" />}
                </button>
              </div>
              {searchResults && (
                <div className="mt-3 max-h-96 overflow-y-auto space-y-2">
                  {searchResults.length === 0 && <p className={`text-sm ${theme.textMuted}`}>Không tìm thấy truyện nào trên TruyệnFull.</p>}
                  {searchResults.map((r) => (
                    <button key={r.url} onClick={() => openUrl(r.url)} disabled={isLoadingWeb}
                      className={`w-full flex gap-3 items-center text-left p-2 rounded-xl ${theme.button} disabled:opacity-50`}>
                      {r.cover
                        ? <img src={r.cover} alt="" loading="lazy" referrerPolicy="no-referrer" onError={(e) => { e.currentTarget.style.visibility = 'hidden'; }} className="w-10 h-14 object-cover rounded flex-shrink-0" />
                        : <BookOpen className="w-10 h-10 p-2 flex-shrink-0 opacity-60" />}
                      <div className="min-w-0">
                        <div className="font-semibold truncate">{r.title}</div>
                        <div className={`text-xs ${theme.textMuted} truncate`}>{[r.author, r.info].filter(Boolean).join(' • ')}</div>
                      </div>
                    </button>
                  ))}
                  {isLoadingWeb && <p className={`text-xs ${theme.accent}`}>{loadProgress || 'Đang mở truyện...'}</p>}
                </div>
              )}
            </div>

            <div className={`${theme.card} border rounded-2xl p-5 mb-4`}>
              <h2 className="text-lg font-semibold mb-1 flex items-center gap-2">
                <Globe className="w-5 h-5" /> Mở truyện từ trang khác
              </h2>
              <p className={`text-xs ${theme.textMuted} mb-3`}>
                Dán link trang giới thiệu truyện (có mục lục) hoặc link một chương — app sẽ tự lấy nội dung và đọc nối tiếp các chương.
              </p>
              <div className="flex gap-2">
                <input type="url" value={webUrl} onChange={(e) => setWebUrl(e.target.value)}
                  placeholder="https://..."
                  className={`flex-1 min-w-0 px-4 py-3 rounded-xl ${theme.input} border focus:outline-none focus:ring-2 focus:ring-amber-500`}
                  onKeyDown={(e) => e.key === 'Enter' && openUrl(webUrl)} />
                <button onClick={() => openUrl(webUrl)} disabled={isLoadingWeb}
                  className={`${theme.buttonPrimary} font-semibold px-5 py-3 rounded-xl disabled:opacity-50`}>
                  {isLoadingWeb ? <Loader className="w-5 h-5 animate-spin" /> : 'Mở'}
                </button>
              </div>
              {loadProgress && <p className={`text-xs mt-2 ${theme.accent}`}>{loadProgress}</p>}
              <button onClick={() => setShowSourceSettings(!showSourceSettings)} className={`text-xs mt-3 underline ${theme.textMuted}`}>
                {showSourceSettings ? 'Ẩn' : 'Cài đặt'} nguồn & proxy
              </button>
              {showSourceSettings && (
                <div className="mt-3 space-y-3">
                  <div>
                    <label className={`text-xs ${theme.textMuted} block mb-1`}>Trang dùng để tìm kiếm (giao diện TruyệnFull)</label>
                    <input type="url" value={searchOrigin} onChange={(e) => setSearchOrigin(e.target.value)}
                      className={`w-full px-3 py-2 rounded-lg text-sm ${theme.input} border`} />
                  </div>
                  <div>
                    <label className={`text-xs ${theme.textMuted} block mb-1`}>
                      Proxy CORS riêng (tuỳ chọn, dùng <code>{'{url}'}</code> làm chỗ thay link)
                    </label>
                    <input type="url" value={customProxy} placeholder="https://my-proxy.example.com/?url={url}"
                      onChange={(e) => { setCustomProxyState(e.target.value); setCustomProxy(e.target.value); }}
                      className={`w-full px-3 py-2 rounded-lg text-sm ${theme.input} border`} />
                  </div>
                </div>
              )}
            </div>

            <div className={`${theme.card} border rounded-2xl p-5 mb-4`}>
              <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                <Upload className="w-5 h-5" /> Tải file truyện
              </h2>
              <button onClick={() => fileInputRef.current?.click()} disabled={isLoadingFile}
                className={`w-full ${theme.button} font-semibold py-3 rounded-xl disabled:opacity-50`}>
                {isLoadingFile ? (
                  <span className="flex items-center justify-center gap-2"><Loader className="w-5 h-5 animate-spin" /> Đang xử lý...</span>
                ) : '📁 Chọn file (TXT, EPUB, HTML)'}
              </button>
              <input ref={fileInputRef} type="file" accept=".txt,.epub,.html,.htm" onChange={handleFileUpload} className="hidden" />
            </div>

            {visibleLibrary.length > 0 && (
              <div className={`${theme.card} border rounded-2xl p-5 mb-4`}>
                <h2 className="text-lg font-semibold mb-3 flex items-center gap-2">
                  <BookOpen className="w-5 h-5" /> Tủ truyện ({visibleLibrary.length})
                </h2>
                <div className="space-y-2">
                  {visibleLibrary.map((e) => (
                    <div key={e.sourceUrl} className={`flex items-center gap-3 p-2 rounded-xl ${theme.button}`}>
                      <button onClick={() => openLibraryEntry(e)} className="flex-1 min-w-0 flex items-center gap-3 text-left">
                        {e.cover
                          ? <img src={e.cover} alt="" loading="lazy" referrerPolicy="no-referrer" className="w-10 h-14 object-cover rounded flex-shrink-0" />
                          : <BookOpen className="w-10 h-10 p-2 flex-shrink-0 opacity-60" />}
                        <div className="min-w-0">
                          <div className="font-semibold truncate">{e.title}</div>
                          <div className={`text-xs ${theme.textMuted} truncate`}>
                            Đang nghe: {e.lastTitle || `Chương ${e.lastIndex + 1}`} ({e.lastIndex + 1}/{e.chapters.length})
                          </div>
                        </div>
                      </button>
                      <button onClick={() => removeLibraryEntry(e.sourceUrl)} className="p-2 opacity-60 hover:opacity-100" title="Xoá khỏi tủ">
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </>
        )}

        {chapters.length > 0 && (
          <Reader
            storyKey={story?.sourceUrl || story?.title || 'story'}
            storyTitle={story?.title || ''}
            chapters={readerChapters}
            chapterIndex={currentChapterIndex}
            text={readerText}
            words={readerNeedsTranslation && !translatedChapter ? [] : chapterWords}
            breakStarts={breakStarts}
            softStarts={softStarts}
            waiting={readerWaiting}
            waitingLabel={isTranslating ? `Đang dịch AI... ${translationProgress}%` : 'Đang tải chương...'}
            darkMode={darkMode}
            onPrev={prevChapter}
            onNext={nextChapter}
            onSelectChapter={goToChapter}
            onExit={closeStory}
            onRefresh={canRefreshStory ? () => refreshGoogleDoc({ quiet: true }) : undefined}
            message={errorMsg ? { kind: 'error', text: errorMsg } : notice ? { kind: 'ok', text: notice } : null}
            onDismissMessage={() => { setErrorMsg(''); setNotice(''); }}
            audio={{
              playing: isPlaying || isLoadingAudio,
              busy: isLoadingAudio,
              disabled: isTranslating || isLoadingChapter,
              currentWordIndex,
              onToggle: playFromView,
              onSkip: skipAudio,
              skipSeconds: SKIP_SECONDS,
              skipByChunk: ttsMode !== 'edge',
              canSkip: isPlaying && !isLoadingAudio,
              onSeek: seekToWord,
              speechRate,
              onSpeechRate: (v) => { setSpeechRate(v); audioCacheRef.current.clear(); },
              voiceGender,
              onVoiceGender: (g) => { setVoiceGender(g); audioCacheRef.current.clear(); },
              autoScroll,
              onAutoScroll: setAutoScroll,
              autoNext,
              onAutoNext: setAutoNext,
              ttsMode,
              onTtsMode: (m) => { stopAllAudio(); setTtsMode(m); },
              autoTranslate,
              onAutoTranslate: setAutoTranslate,
              translateEngine,
              onTranslateEngine: setTranslateEngine,
              onClearTranslateCache: () => {
                translateCacheRef.current.clear();
                localStorage.removeItem('translate_cache');
                setNotice('Đã xóa cache dịch');
              },
            }}
          />
        )}

      </div>
    </div>
  );
}
