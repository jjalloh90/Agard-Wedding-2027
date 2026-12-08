import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  MessageSquare,
  Upload,
  Download,
  Plus,
  Copy,
  Check,
  Trash2,
  Search,
  CheckCircle2,
  RotateCcw,
  Users,
  Smartphone,
  ExternalLink,
  Image as ImageIcon,
  Share2,
  Cloud,
  RefreshCw,
  ArrowDown,
} from 'lucide-react';

const FLYER_IMAGE_PATH = '/assets/aistudio/IMG_1284_cd807af0.jpeg';

export interface TextGuest {
  id: string;
  name: string;
  phone: string;
  email: string;
  partySize: number;
}

interface AvailabilitySummaryItem {
  name: string;
  email: string;
  status: 'yes' | 'maybe' | 'no';
  partyMembers?: Array<{ name: string; status: 'yes' | 'maybe' | 'no' }>;
}

interface TextRemindersProps {
  passcode: string;
  websiteUrl: string;
  availabilityDeadline: string;
  availabilityResponses: AvailabilitySummaryItem[];
  onRefreshResponses?: () => void;
  refreshingResponses?: boolean;
}

const STORAGE_GUESTS_KEY = 'agard_text_reminders_guests_v1';
const STORAGE_SENT_KEY = 'agard_text_reminders_sent_v1';
const STORAGE_TEMPLATE_KEY = 'agard_text_reminders_template_v1';

const LEGACY_DEFAULT_TEMPLATE = `Hi {name}! Quick wedding reminder from Jenneba & Troy — we recently emailed our Save the Dates for Saturday, Sept 11, 2027 in Leesburg, VA (a few landed in spam!). Please confirm your availability by {deadline} using your personal link:\n{link}\n\nWedding website: {website}`;

const DEFAULT_TEMPLATE = `Hi {name}! Quick wedding reminder from Jenneba & Troy — we recently emailed our Save the Dates for Saturday, Sept 11, 2027 in Leesburg, VA (a few landed in spam!). Tap your personal link below to confirm your availability by {deadline} and explore our wedding website:\n{link}`;

const WEBSITE_ONLY_TEMPLATE = `Hi {name}! Quick wedding reminder from Jenneba & Troy for our celebration on Saturday, Sept 11, 2027 in Leesburg, VA. Visit our wedding website for travel, hotel, and event details:\n{website}`;

function upgradeLegacyTemplate(saved: string): string {
  return saved.trim() === LEGACY_DEFAULT_TEMPLATE.trim() ? DEFAULT_TEMPLATE : saved;
}

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;

  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if ((ch === ',' || ch === '\t' || ch === ';') && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function normalizePhoneDigits(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  const hasPlus = trimmed.startsWith('+');
  const digits = trimmed.replace(/\D/g, '');
  if (digits.length < 7) return '';
  if (hasPlus) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith('1')) return `+${digits}`;
  return `+${digits}`;
}

function formatDisplayPhone(raw: string): string {
  const digits = raw.replace(/\D/g, '');
  if (digits.length === 10) {
    return `(${digits.slice(0, 3)}) ${digits.slice(3, 6)}-${digits.slice(6)}`;
  }
  if (digits.length === 11 && digits.startsWith('1')) {
    return `+1 (${digits.slice(1, 4)}) ${digits.slice(4, 7)}-${digits.slice(7)}`;
  }
  return raw.trim();
}

function looksLikePhone(value: string): boolean {
  const cleaned = value.trim();
  if (!cleaned || cleaned.includes('@')) return false;
  if (!/^[+\d().\s-]+$/.test(cleaned)) return false;
  const digits = cleaned.replace(/\D/g, '');
  return digits.length >= 7 && digits.length <= 15;
}

function parsePartySizeCell(cell: string): number | null {
  const trimmed = cell.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const n = parseInt(trimmed, 10);
  return n >= 1 && n <= 12 ? n : null;
}

function inferPartySize(name: string): number {
  const trimmed = name.trim();
  if (!trimmed) return 1;
  const parts = trimmed
    .split(/\s*&\s*|\s+and\s+|\s*\+\s*/i)
    .map((p) => p.trim())
    .filter(Boolean);
  return Math.max(1, Math.min(12, parts.length));
}

function parseTextGuestInput(raw: string): {
  parsed: Array<{ name: string; phone: string; email: string; partySize: number }>;
  invalidLines: string[];
} {
  const lines = raw
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  const parsed: Array<{ name: string; phone: string; email: string; partySize: number }> = [];
  const invalidLines: string[] = [];

  let phoneColIdx = -1;
  let emailColIdx = -1;
  let partySizeColIdx = -1;
  let nameColIdx = -1;
  let firstNameColIdx = -1;
  let lastNameColIdx = -1;

  for (let lineIdx = 0; lineIdx < lines.length; lineIdx++) {
    const line = lines[lineIdx];
    const cells = parseCsvLine(line).map((c) => c.replace(/^["']|["']$/g, '').trim());

    // Detect header row
    if (
      lineIdx === 0 &&
      cells.some((c) => /^(phone|mobile|cell|telephone|tel|number|name|first\s*name|email)$/i.test(c))
    ) {
      cells.forEach((cell, idx) => {
        if (/^(phone|phone\s*number|mobile|cell|cell\s*phone|telephone|tel)$/i.test(cell)) {
          phoneColIdx = idx;
        } else if (/^(e-?mail|email\s*address)$/i.test(cell)) {
          emailColIdx = idx;
        } else if (/^(party\s*size|guests?|guest\s*count|headcount|seats?|count|#\s*of\s*guests?)$/i.test(cell)) {
          partySizeColIdx = idx;
        } else if (/^(first\s*name|first)$/i.test(cell)) {
          firstNameColIdx = idx;
        } else if (/^(last\s*name|last|surname)$/i.test(cell)) {
          lastNameColIdx = idx;
        } else if (/^(name|full\s*name|guest\s*name|party|party\s*name|household)$/i.test(cell)) {
          nameColIdx = idx;
        }
      });
      continue;
    }

    // Locate phone cell
    let foundPhoneIdx = -1;
    if (phoneColIdx >= 0 && cells[phoneColIdx] && looksLikePhone(cells[phoneColIdx])) {
      foundPhoneIdx = phoneColIdx;
    } else {
      foundPhoneIdx = cells.findIndex((c) => looksLikePhone(c));
    }

    if (foundPhoneIdx === -1) {
      invalidLines.push(line);
      continue;
    }

    const rawPhone = cells[foundPhoneIdx];
    const normalizedPhone = normalizePhoneDigits(rawPhone);
    if (!normalizedPhone) {
      invalidLines.push(line);
      continue;
    }

    // Optional email
    let email = '';
    if (emailColIdx >= 0 && cells[emailColIdx] && EMAIL_REGEX.test(cells[emailColIdx])) {
      email = cells[emailColIdx];
    } else {
      const emailCell = cells.find((c) => EMAIL_REGEX.test(c));
      if (emailCell) email = emailCell;
    }

    // Optional party size
    let explicitPartySize: number | null = null;
    if (partySizeColIdx >= 0 && cells[partySizeColIdx]) {
      explicitPartySize = parsePartySizeCell(cells[partySizeColIdx]);
    }

    // Name extraction
    let name = '';
    if (nameColIdx >= 0 && cells[nameColIdx]) {
      name = cells[nameColIdx];
    } else if (firstNameColIdx >= 0 || lastNameColIdx >= 0) {
      name = [
        firstNameColIdx >= 0 ? cells[firstNameColIdx] || '' : '',
        lastNameColIdx >= 0 ? cells[lastNameColIdx] || '' : '',
      ]
        .filter(Boolean)
        .join(' ')
        .trim();
    } else {
      const nameParts: string[] = [];
      for (let i = 0; i < cells.length; i++) {
        if (i === foundPhoneIdx || i === emailColIdx || i === partySizeColIdx) continue;
        const cell = cells[i];
        if (!cell || EMAIL_REGEX.test(cell)) continue;
        if (explicitPartySize === null && parsePartySizeCell(cell) !== null && nameParts.length > 0) {
          explicitPartySize = parsePartySizeCell(cell);
          continue;
        }
        nameParts.push(cell);
      }
      name = nameParts.join(' ').trim();
    }

    const partySize = explicitPartySize ?? inferPartySize(name);
    parsed.push({
      name,
      phone: normalizedPhone,
      email,
      partySize,
    });
  }

  return { parsed, invalidLines };
}

function buildSmsHref(phone: string, body: string): string {
  const cleanedPhone = phone.replace(/[^\d+]/g, '');
  const encodedBody = encodeURIComponent(body);
  // Using '?&body=' works reliably across macOS Messages, iOS Messages, and Android SMS
  return `sms:${cleanedPhone}?&body=${encodedBody}`;
}

function buildWhatsAppHref(phone: string, body: string): string {
  const digitsOnly = phone.replace(/\D/g, '');
  return `https://wa.me/${digitsOnly}?text=${encodeURIComponent(body)}`;
}

export default function TextReminders({
  passcode,
  websiteUrl,
  availabilityDeadline,
  availabilityResponses,
  onRefreshResponses,
  refreshingResponses = false,
}: TextRemindersProps) {
  const [guests, setGuests] = useState<TextGuest[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_GUESTS_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore corrupted localStorage
    }
    return [];
  });

  const [sentIds, setSentIds] = useState<string[]>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_SENT_KEY);
      if (saved) {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // Ignore corrupted localStorage
    }
    return [];
  });

  const [template, setTemplate] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(STORAGE_TEMPLATE_KEY);
      if (saved && saved.trim()) return upgradeLegacyTemplate(saved);
    } catch {
      // Ignore
    }
    return DEFAULT_TEMPLATE;
  });

  const [syncState, setSyncState] = useState<'loading' | 'saving' | 'saved' | 'error'>('loading');
  const [hasLoadedFromServer, setHasLoadedFromServer] = useState(false);

  const [rawInput, setRawInput] = useState('');
  const [parseFeedback, setParseFeedback] = useState<{
    added: number;
    duplicates: number;
    invalid: string[];
  } | null>(null);

  const [manualName, setManualName] = useState('');
  const [manualPhone, setManualPhone] = useState('');
  const [manualEmail, setManualEmail] = useState('');
  const [manualSeats, setManualSeats] = useState(1);
  const [manualError, setManualError] = useState('');

  const [filterMode, setFilterMode] = useState<
    'needs_reminder' | 'unanswered' | 'replied' | 'sent' | 'all'
  >('needs_reminder');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [sharingId, setSharingId] = useState<string | null>(null);
  const [shareFeedback, setShareFeedback] = useState<string>('');
  const [copiedFlyer, setCopiedFlyer] = useState(false);

  const [testName, setTestName] = useState('Jenneba & Troy');
  const [testPhone, setTestPhone] = useState('');
  const [testSeats, setTestSeats] = useState(2);
  const [testCopied, setTestCopied] = useState(false);
  const [testFeedback, setTestFeedback] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const queueSectionRef = useRef<HTMLDivElement | null>(null);
  const cachedFlyerFileRef = useRef<File | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const skipNextAutoSaveRef = useRef(true);
  const initialLocalStateRef = useRef({ guests, sentIds, template });

  const persistToServer = async (
    nextGuests: TextGuest[],
    nextSentIds: string[],
    nextTemplate: string,
    useKeepalive = false
  ) => {
    if (!passcode) return;
    setSyncState('saving');
    try {
      const body = JSON.stringify({
        passcode,
        guests: nextGuests,
        sentIds: nextSentIds,
        template: nextTemplate,
      });
      // Browsers hard-reject fetch({ keepalive: true }) when payload > 64KB, so only use it for small quick-tap saves
      const allowKeepalive = useKeepalive && body.length < 55000;
      const res = await fetch('/api/save-the-dates/text-reminders/save', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        ...(allowKeepalive ? { keepalive: true } : {}),
        body,
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.success) {
        setSyncState('saved');
      } else {
        setSyncState('error');
      }
    } catch {
      setSyncState('error');
    }
  };

  // Load synced guest list from the website server on mount (enables MacBook upload -> iPhone texting)
  useEffect(() => {
    if (!passcode) return;
    let cancelled = false;

    const loadFromServer = async () => {
      setSyncState('loading');
      try {
        const res = await fetch('/api/save-the-dates/text-reminders/load', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ passcode }),
        });
        const data = await res.json().catch(() => ({}));
        if (cancelled) return;

        if (!res.ok || !data.success) {
          setSyncState('error');
          setHasLoadedFromServer(true);
          skipNextAutoSaveRef.current = true;
          return;
        }

        const serverGuests: TextGuest[] = Array.isArray(data.guests) ? data.guests : [];
        const serverSentIds: string[] = Array.isArray(data.sentIds) ? data.sentIds : [];
        const rawServerTemplate: string =
          typeof data.template === 'string' && data.template.trim() ? data.template : '';
        const serverTemplate = rawServerTemplate ? upgradeLegacyTemplate(rawServerTemplate) : '';
        const upgradedLegacy =
          Boolean(rawServerTemplate) && rawServerTemplate.trim() !== serverTemplate.trim();

        if (serverGuests.length > 0) {
          skipNextAutoSaveRef.current = true;
          setGuests(serverGuests);
          setSentIds(serverSentIds);
          if (serverTemplate) setTemplate(serverTemplate);
          setSyncState('saved');
          setHasLoadedFromServer(true);
          if (upgradedLegacy) {
            void persistToServer(serverGuests, serverSentIds, serverTemplate);
          }
        } else if (initialLocalStateRef.current.guests.length > 0) {
          // One-time auto-migration: push existing browser-only list up to the website server
          skipNextAutoSaveRef.current = true;
          setHasLoadedFromServer(true);
          await persistToServer(
            initialLocalStateRef.current.guests,
            initialLocalStateRef.current.sentIds,
            initialLocalStateRef.current.template
          );
        } else {
          // Both server and local have 0 guests; keep any saved template without overwriting guests
          skipNextAutoSaveRef.current = true;
          if (serverTemplate) setTemplate(serverTemplate);
          setSyncState('saved');
          setHasLoadedFromServer(true);
        }
      } catch {
        if (!cancelled) {
          setSyncState('error');
          setHasLoadedFromServer(true);
          skipNextAutoSaveRef.current = true;
        }
      }
    };

    void loadFromServer();
    return () => {
      cancelled = true;
    };
  }, [passcode]);

  // Keep localStorage mirrored as an offline backup
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_GUESTS_KEY, JSON.stringify(guests));
    } catch {
      // Ignore quota errors
    }
  }, [guests]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_SENT_KEY, JSON.stringify(sentIds));
    } catch {
      // Ignore quota errors
    }
  }, [sentIds]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TEMPLATE_KEY, template);
    } catch {
      // Ignore quota errors
    }
  }, [template]);

  // Auto-save changes back to the website server (debounced briefly for smooth typing)
  useEffect(() => {
    if (!hasLoadedFromServer || !passcode) return;
    if (skipNextAutoSaveRef.current) {
      skipNextAutoSaveRef.current = false;
      return;
    }

    if (saveTimerRef.current) {
      window.clearTimeout(saveTimerRef.current);
    }
    saveTimerRef.current = window.setTimeout(() => {
      void persistToServer(guests, sentIds, template);
    }, 400);

    return () => {
      if (saveTimerRef.current) {
        window.clearTimeout(saveTimerRef.current);
      }
    };
  }, [guests, sentIds, template, hasLoadedFromServer, passcode]);

  const cleanWebsiteUrl = useMemo(() => {
    const trimmed = websiteUrl.trim().replace(/\/+$/, '');
    if (/^https?:\/\//i.test(trimmed)) return trimmed;
    return 'https://agardwedding2027.com';
  }, [websiteUrl]);

  const splitNormalizedNames = (raw: string): string[] => {
    const trimmed = raw.trim().toLowerCase();
    if (!trimmed) return [];
    const parts = trimmed
      .split(/\s*&\s*|\s+and\s+|\s*\+\s*|\s*,\s*/i)
      .map((p) => p.trim())
      .filter((p) => p.length >= 2);
    return Array.from(new Set([trimmed, ...parts]));
  };

  const replyLookup = useMemo(() => {
    const byEmail = new Map<string, AvailabilitySummaryItem>();
    const byName = new Map<string, AvailabilitySummaryItem>();

    for (const r of availabilityResponses) {
      if (r.email) {
        byEmail.set(r.email.trim().toLowerCase(), r);
      }
      for (const variant of splitNormalizedNames(r.name || '')) {
        byName.set(variant, r);
      }
      if (Array.isArray(r.partyMembers)) {
        for (const m of r.partyMembers) {
          for (const variant of splitNormalizedNames(m.name || '')) {
            byName.set(variant, r);
          }
        }
      }
    }

    return { byEmail, byName };
  }, [availabilityResponses]);

  const getGuestReply = (g: TextGuest): AvailabilitySummaryItem | null => {
    if (g.email) {
      const hit = replyLookup.byEmail.get(g.email.trim().toLowerCase());
      if (hit) return hit;
    }
    if (g.name) {
      for (const variant of splitNormalizedNames(g.name)) {
        const hit = replyLookup.byName.get(variant);
        if (hit) return hit;
      }
    }
    return null;
  };

  const hasGuestReplied = (g: TextGuest): boolean => Boolean(getGuestReply(g));

  const sentSet = useMemo(() => new Set(sentIds), [sentIds]);

  const buildPersonalizedLink = (guest: TextGuest): string => {
    const params = new URLSearchParams();
    if (guest.name.trim()) params.set('name', guest.name.trim());
    if (guest.email.trim()) params.set('email', guest.email.trim());
    params.set('party', String(guest.partySize || 1));
    if (availabilityDeadline.trim()) params.set('deadline', availabilityDeadline.trim());
    return `${cleanWebsiteUrl}/availability?${params.toString()}`;
  };

  const buildPersonalizedMessage = (guest: TextGuest): string => {
    const guestName = guest.name.trim() || 'there';
    const personalLink = buildPersonalizedLink(guest);
    const deadline = availabilityDeadline.trim() || 'January 31, 2027';

    return template
      .replace(/\{name\}/gi, guestName)
      .replace(/\{link\}/gi, personalLink)
      .replace(/\{website\}/gi, cleanWebsiteUrl)
      .replace(/\{deadline\}/gi, deadline);
  };

  const mergeIncomingGuests = (
    incoming: Array<{ name: string; phone: string; email: string; partySize: number }>,
    invalid: string[]
  ) => {
    const updated = [...guests];
    const indexByPhone = new Map<string, number>();
    updated.forEach((g, idx) => indexByPhone.set(g.phone.replace(/\D/g, ''), idx));

    let added = 0;
    let duplicates = 0;

    for (const item of incoming) {
      const key = item.phone.replace(/\D/g, '');
      const existingIdx = indexByPhone.get(key);
      if (existingIdx !== undefined) {
        duplicates++;
        const existing = updated[existingIdx];
        if (item.name && existing.name && !existing.name.toLowerCase().includes(item.name.toLowerCase())) {
          existing.name = `${existing.name} & ${item.name}`;
          existing.partySize = Math.min(12, existing.partySize + item.partySize);
        } else if (item.name && !existing.name) {
          existing.name = item.name;
          existing.partySize = Math.max(existing.partySize, item.partySize);
        }
        if (item.email && !existing.email) {
          existing.email = item.email;
        }
      } else {
        indexByPhone.set(key, updated.length);
        updated.push({
          id: `${key}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          name: item.name,
          phone: item.phone,
          email: item.email,
          partySize: item.partySize,
        });
        added++;
      }
    }

    setGuests(updated);
    setParseFeedback({ added, duplicates, invalid });
    // Immediately persist uploaded contacts to the website server so they appear right away on iPhone
    if (passcode) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      skipNextAutoSaveRef.current = true;
      void persistToServer(updated, sentIds, template);
    }
  };

  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const content = typeof reader.result === 'string' ? reader.result : '';
      const { parsed, invalidLines } = parseTextGuestInput(content);
      mergeIncomingGuests(parsed, invalidLines);
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  const handleImportText = () => {
    if (!rawInput.trim()) return;
    const { parsed, invalidLines } = parseTextGuestInput(rawInput);
    mergeIncomingGuests(parsed, invalidLines);
    setRawInput('');
  };

  const handleAddManual = (e: React.FormEvent) => {
    e.preventDefault();
    setManualError('');
    const normalizedPhone = normalizePhoneDigits(manualPhone);
    if (!normalizedPhone) {
      setManualError('Please enter a valid 10-digit (or international) phone number.');
      return;
    }
    const cleanEmail = manualEmail.trim();
    if (cleanEmail && !EMAIL_REGEX.test(cleanEmail)) {
      setManualError('Please enter a valid email address or leave email blank.');
      return;
    }
    const key = normalizedPhone.replace(/\D/g, '');
    if (guests.some((g) => g.phone.replace(/\D/g, '') === key)) {
      setManualError('This phone number is already on your text reminder list.');
      return;
    }

    const updatedGuests = [
      ...guests,
      {
        id: `${key}-${Date.now()}`,
        name: manualName.trim(),
        phone: normalizedPhone,
        email: cleanEmail,
        partySize: manualSeats,
      },
    ];
    setGuests(updatedGuests);
    if (passcode) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      skipNextAutoSaveRef.current = true;
      void persistToServer(updatedGuests, sentIds, template);
    }
    setManualName('');
    setManualPhone('');
    setManualEmail('');
    setManualSeats(1);
  };

  const downloadSampleCsv = () => {
    const sample =
      'Name,Phone,Email,Party Size\nJohn & Jane Smith,240-555-0199,smiths@example.com,2\nJordan Taylor,301-555-0142,jordan@example.com,1\n';
    const blob = new Blob([sample], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', 'wedding-text-reminders-template.csv');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  const markSent = (id: string) => {
    if (sentIds.includes(id)) return;
    const nextSentIds = [...sentIds, id];
    setSentIds(nextSentIds);
    // Flush immediately with keepalive (when payload fits) so switching to iPhone Messages still saves progress
    if (passcode) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      skipNextAutoSaveRef.current = true;
      void persistToServer(guests, nextSentIds, template, true);
    }
  };

  const toggleSent = (id: string) => {
    const nextSentIds = sentIds.includes(id)
      ? sentIds.filter((item) => item !== id)
      : [...sentIds, id];
    setSentIds(nextSentIds);
    if (passcode) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      skipNextAutoSaveRef.current = true;
      void persistToServer(guests, nextSentIds, template);
    }
  };

  const handleCopyText = (guest: TextGuest) => {
    const body = buildPersonalizedMessage(guest);
    navigator.clipboard.writeText(body);
    setCopiedId(guest.id);
    markSent(guest.id);
    setTimeout(() => {
      setCopiedId((cur) => (cur === guest.id ? null : cur));
    }, 2000);
  };

  const getFlyerFile = async (): Promise<File | null> => {
    if (cachedFlyerFileRef.current) return cachedFlyerFileRef.current;
    try {
      const res = await fetch(FLYER_IMAGE_PATH);
      if (!res.ok) return null;
      const blob = await res.blob();
      const file = new File([blob], 'Jenneba-and-Troy-Save-the-Date.jpg', {
        type: 'image/jpeg',
      });
      cachedFlyerFileRef.current = file;
      return file;
    } catch {
      return null;
    }
  };

  const handleDownloadFlyer = () => {
    const link = document.createElement('a');
    link.href = FLYER_IMAGE_PATH;
    link.setAttribute('download', 'Jenneba-and-Troy-Save-the-Date.jpg');
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  const handleCopyFlyerImage = async () => {
    setShareFeedback('');
    try {
      const img = new window.Image();
      img.crossOrigin = 'anonymous';
      await new Promise<void>((resolve, reject) => {
        img.onload = () => resolve();
        img.onerror = () => reject(new Error('Failed to load flyer'));
        img.src = FLYER_IMAGE_PATH;
      });
      const canvas = document.createElement('canvas');
      canvas.width = img.naturalWidth;
      canvas.height = img.naturalHeight;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('No canvas context');
      ctx.drawImage(img, 0, 0);
      const pngBlob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob((b) => resolve(b), 'image/png')
      );
      if (pngBlob && typeof ClipboardItem !== 'undefined' && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({ 'image/png': pngBlob })]);
        setCopiedFlyer(true);
        setTimeout(() => setCopiedFlyer(false), 2500);
        return;
      }
      handleDownloadFlyer();
      setShareFeedback('Flyer downloaded so you can drop it straight into your message.');
    } catch {
      handleDownloadFlyer();
      setShareFeedback('Flyer downloaded so you can drop it straight into your message.');
    }
  };

  const handleShareWithFlyer = async (guest: TextGuest, isTest = false) => {
    if (isTest) {
      setTestFeedback('');
    } else {
      setShareFeedback('');
    }
    setSharingId(guest.id);
    const body = buildPersonalizedMessage(guest);
    const displayPhone = formatDisplayPhone(guest.phone);
    const setNotice = isTest ? setTestFeedback : setShareFeedback;

    try {
      const flyerFile = await getFlyerFile();
      if (
        flyerFile &&
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function'
      ) {
        const shareData: ShareData = {
          files: [flyerFile],
          title: 'Save the Date — Jenneba & Troy',
          text: body,
        };
        const canShareFiles =
          typeof navigator.canShare === 'function' ? navigator.canShare({ files: [flyerFile] }) : true;

        if (canShareFiles) {
          await navigator.share(shareData);
          if (!isTest) markSent(guest.id);
          return;
        }
      }

      // Desktop / non-file-share fallback: copy message + download flyer & guide user
      await navigator.clipboard.writeText(body).catch(() => {});
      handleDownloadFlyer();
      setNotice(
        `Copied ${guest.name || displayPhone}'s message and downloaded the flyer — paste the message into Messages for ${displayPhone} and attach the flyer (or use "Send Text" directly, which shows the flyer automatically in the link preview!).`
      );
      if (!isTest) markSent(guest.id);
    } catch (err: unknown) {
      // Ignore user cancelling native share sheet
      if (err instanceof DOMException && err.name === 'AbortError') {
        return;
      }
      await navigator.clipboard.writeText(body).catch(() => {});
      setNotice(
        `Copied ${guest.name || displayPhone}'s message to your clipboard. Use "Send Text" to open Messages directly—the link automatically displays the flyer preview.`
      );
    } finally {
      setSharingId(null);
    }
  };

  const updateGuestSeats = (id: string, partySize: number) => {
    setGuests((prev) =>
      prev.map((g) => (g.id === id ? { ...g, partySize: Math.max(1, Math.min(12, partySize)) } : g))
    );
  };

  const updateGuestName = (id: string, name: string) => {
    setGuests((prev) => prev.map((g) => (g.id === id ? { ...g, name } : g)));
  };

  const removeGuest = (id: string) => {
    const nextGuests = guests.filter((g) => g.id !== id);
    const nextSentIds = sentIds.filter((item) => item !== id);
    setGuests(nextGuests);
    setSentIds(nextSentIds);
    if (passcode) {
      if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
      skipNextAutoSaveRef.current = true;
      void persistToServer(nextGuests, nextSentIds, template);
    }
  };

  const filteredGuests = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return guests.filter((g) => {
      const replied = hasGuestReplied(g);
      const sent = sentSet.has(g.id);
      if (filterMode === 'needs_reminder' && (replied || sent)) return false;
      if (filterMode === 'unanswered' && replied) return false;
      if (filterMode === 'replied' && !replied) return false;
      if (filterMode === 'sent' && !sent) return false;
      if (q) {
        const hay = `${g.name} ${g.phone} ${g.email}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [guests, filterMode, sentSet, searchQuery, replyLookup]);

  const textedCount = guests.filter((g) => sentSet.has(g.id)).length;
  const repliedCount = guests.filter((g) => hasGuestReplied(g)).length;
  const needsReminderCount = guests.filter((g) => !hasGuestReplied(g) && !sentSet.has(g.id)).length;
  const previewGuest: TextGuest = guests[0] || {
    id: 'preview',
    name: 'John & Jane Smith',
    phone: '+12405550199',
    email: 'smiths@example.com',
    partySize: 2,
  };

  const scrollToQueue = () => {
    queueSectionRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  return (
    <div className="col-span-full space-y-10">
      {/* Intro Callout */}
      <div className="border-2 border-ink bg-cream p-6 sm:p-8 flex flex-col md:flex-row md:items-center justify-between gap-5">
        <div className="space-y-2 max-w-2xl">
          <div className="flex flex-wrap items-center gap-3 text-xs uppercase tracking-[0.2em] font-display font-bold text-[#8A6B2F]">
            <span className="inline-flex items-center gap-2">
              <Smartphone size={16} className="text-burgundy shrink-0" />
              <span>Synced Across MacBook &amp; iPhone · 100% Free</span>
            </span>
            {syncState === 'error' ? (
              <button
                type="button"
                onClick={() => void persistToServer(guests, sentIds, template)}
                className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-white border border-burgundy text-[11px] font-sans font-semibold normal-case tracking-normal text-burgundy hover:bg-burgundy hover:text-white transition-colors cursor-pointer"
              >
                <Cloud size={12} className="shrink-0" />
                Saved locally · tap to retry sync
              </button>
            ) : (
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-white border border-ink/20 text-[11px] font-sans font-semibold normal-case tracking-normal text-ink/80">
                <Cloud size={12} className="text-burgundy shrink-0" />
                {syncState === 'loading'
                  ? 'Loading saved list...'
                  : syncState === 'saving'
                  ? 'Saving to website...'
                  : 'Saved on website · ready on your phone'}
              </span>
            )}
          </div>
          <h2 className="text-2xl sm:text-3xl font-serif text-ink uppercase">
            Text Message Reminder Studio
          </h2>
          <p className="font-sans text-sm sm:text-base text-ink/80 leading-relaxed">
            Upload your guest list once on your computer — it stays saved right here on the website. Then open <strong>{cleanWebsiteUrl.replace(/^https?:\/\//i, '')}/save-the-dates</strong> on your phone and tap <strong>Send Text</strong> down the <strong>Needs Reminder</strong> list (guests who already replied are automatically filtered out).
          </p>
          {guests.length > 0 && (
            <div className="pt-1">
              <button
                type="button"
                onClick={scrollToQueue}
                className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] bg-burgundy text-white text-xs font-display font-bold uppercase tracking-wider hover:bg-ink transition-colors cursor-pointer"
              >
                <ArrowDown size={14} />
                <span>Jump to Reminder Queue ({needsReminderCount} Left to Text)</span>
              </button>
            </div>
          )}
        </div>
        <div className="bg-white border border-ink/20 px-5 py-4 text-center shrink-0 min-w-[165px]">
          <p className="text-xs uppercase tracking-wider font-display font-bold text-ink/60 mb-1">
            Needs Reminder
          </p>
          <p className="text-3xl font-serif text-burgundy tabular-nums">
            {needsReminderCount} <span className="text-lg text-ink/50">/ {guests.length}</span>
          </p>
          <p className="text-xs font-sans text-ink/65">
            {repliedCount} replied · {textedCount} texted
          </p>
        </div>
      </div>

      {/* Send a Test Text First (Prominent Top Panel) */}
      {(() => {
        const normalizedTestPhone = normalizePhoneDigits(testPhone);
        const testGuest: TextGuest = {
          id: 'test-guest',
          name: testName.trim() || 'Test Guest',
          phone: normalizedTestPhone,
          email: '',
          partySize: testSeats,
        };
        const testBody = buildPersonalizedMessage(testGuest);
        const testSmsHref = normalizedTestPhone ? buildSmsHref(normalizedTestPhone, testBody) : '';
        const testWhatsappHref = normalizedTestPhone
          ? buildWhatsAppHref(normalizedTestPhone, testBody)
          : '';

        return (
          <div className="border-2 border-ink bg-burgundy text-white p-6 sm:p-8 space-y-4 font-sans">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-2">
              <div>
                <p className="text-xs font-display font-bold uppercase tracking-[0.25em] text-gold mb-1">
                  Test Before Sending
                </p>
                <h3 className="text-xl sm:text-2xl font-serif text-white uppercase">
                  Send a Test Text to Yourself First
                </h3>
              </div>
              <p className="text-xs sm:text-sm text-white/85">
                Won&apos;t add anything to your guest list
              </p>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <input
                type="text"
                value={testName}
                onChange={(e) => setTestName(e.target.value)}
                placeholder="Test Name"
                className="px-3.5 py-2.5 min-h-[44px] bg-white text-ink text-sm outline-none"
              />
              <input
                type="tel"
                value={testPhone}
                onChange={(e) => {
                  setTestPhone(e.target.value);
                  setTestFeedback('');
                }}
                placeholder="Your phone (e.g. 240-383-9238)"
                className="px-3.5 py-2.5 min-h-[44px] bg-white text-ink text-sm outline-none"
              />
              <select
                value={testSeats}
                onChange={(e) => setTestSeats(parseInt(e.target.value, 10))}
                aria-label="Test reserved seats"
                className="px-3.5 py-2.5 min-h-[44px] bg-white text-ink text-sm outline-none"
              >
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'Seat' : 'Seats'}
                  </option>
                ))}
              </select>
            </div>

            <div className="flex flex-wrap gap-2.5">
              {normalizedTestPhone ? (
                <a
                  href={testSmsHref}
                  onClick={() => {
                    navigator.clipboard?.writeText(testBody).catch(() => {});
                    setTestFeedback(
                      'Opening your Messages app with the text pre-filled — just press Send! (The message is also copied to your clipboard in case you want to paste it directly.)'
                    );
                  }}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] bg-gold text-ink text-xs font-display font-black uppercase tracking-wider hover:bg-white transition-colors"
                >
                  <MessageSquare size={14} />
                  <span>Send Test Text</span>
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => setTestFeedback('Enter a valid 10-digit phone number above to open a test text.')}
                  className="inline-flex items-center justify-center gap-2 px-5 py-2.5 min-h-[44px] bg-gold/60 text-ink text-xs font-display font-black uppercase tracking-wider cursor-pointer"
                >
                  <MessageSquare size={14} />
                  <span>Send Test Text</span>
                </button>
              )}

              <button
                type="button"
                disabled={sharingId === 'test-guest'}
                onClick={() => {
                  if (!normalizedTestPhone) {
                    setTestFeedback('Enter a valid 10-digit phone number above first.');
                    return;
                  }
                  void handleShareWithFlyer(testGuest, true);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] border border-gold bg-transparent text-gold text-xs font-display font-bold uppercase tracking-wider hover:bg-gold hover:text-ink transition-colors disabled:opacity-50 cursor-pointer"
              >
                <Share2 size={13} />
                <span>{sharingId === 'test-guest' ? 'Opening...' : 'Test w/ Flyer'}</span>
              </button>

              {normalizedTestPhone && (
                <a
                  href={testWhatsappHref}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] border border-white/40 text-white text-xs font-display font-bold uppercase tracking-wider hover:bg-white/10 transition-colors"
                >
                  <span>WhatsApp</span>
                  <ExternalLink size={13} />
                </a>
              )}

              <button
                type="button"
                onClick={() => {
                  navigator.clipboard.writeText(testBody);
                  setTestCopied(true);
                  setTimeout(() => setTestCopied(false), 2000);
                }}
                className="inline-flex items-center justify-center gap-1.5 px-4 py-2.5 min-h-[44px] border border-white/40 text-white text-xs font-sans font-semibold uppercase tracking-wider hover:bg-white/10 transition-colors cursor-pointer"
              >
                {testCopied ? <Check size={13} className="text-gold" /> : <Copy size={13} />}
                <span>{testCopied ? 'Copied' : 'Copy'}</span>
              </button>
            </div>

            {testFeedback && (
              <p className="text-xs text-gold bg-black/25 border border-gold/40 p-3 leading-relaxed">
                {testFeedback}
              </p>
            )}
          </div>
        );
      })()}

      {/* Top Two Columns: Upload Contacts + Customize Text */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-8 items-start">
        {/* Step 1: Upload / Add Phone List */}
        <div className="border-2 border-ink bg-cream p-6 sm:p-8 space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-4 border-b border-ink/15 pb-4">
            <div>
              <span className="text-xs font-display font-black uppercase tracking-[0.35em] text-burgundy block mb-1">
                Step 01
              </span>
              <h3 className="text-2xl font-serif uppercase text-ink">
                Add Guest Phone Numbers
              </h3>
            </div>
            <button
              type="button"
              onClick={downloadSampleCsv}
              className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] border border-ink bg-white text-xs font-display font-bold uppercase tracking-wider hover:bg-gold transition-colors cursor-pointer"
            >
              <Download size={14} />
              Sample CSV
            </button>
          </div>

          {/* CSV Upload */}
          <div>
            <input
              ref={fileInputRef}
              type="file"
              accept=".csv,.txt,text/csv,text/plain"
              onChange={handleFileUpload}
              className="hidden"
            />
            <button
              type="button"
              onClick={() => fileInputRef.current?.click()}
              className="w-full border-2 border-dashed border-ink/40 hover:border-burgundy bg-white p-6 flex flex-col items-center justify-center gap-2 text-center transition-colors cursor-pointer"
            >
              <Upload size={24} className="text-burgundy" />
              <span className="font-sans font-semibold text-base text-ink">
                Upload CSV with Phone Numbers
              </span>
              <span className="font-sans text-xs text-ink/60">
                Supports Name, Phone, Email (optional), and Party Size columns
              </span>
            </button>
          </div>

          {/* Paste Contacts */}
          <div className="space-y-2.5">
            <label className="block font-sans text-sm font-semibold text-ink">
              Or paste names &amp; phone numbers (one per line)
            </label>
            <textarea
              value={rawInput}
              onChange={(e) => setRawInput(e.target.value)}
              rows={4}
              placeholder={'John & Jane Smith, 240-555-0199, 2\nJordan Taylor, 301-555-0142, 1'}
              className="w-full p-3.5 bg-white border border-ink/30 focus:border-burgundy outline-none font-sans text-sm leading-relaxed"
            />
            <button
              type="button"
              onClick={handleImportText}
              disabled={!rawInput.trim()}
              className="w-full py-3 min-h-[44px] bg-ink text-white text-xs uppercase font-display font-bold tracking-[0.3em] hover:bg-burgundy transition-colors disabled:opacity-40 cursor-pointer"
            >
              Add Pasted Contacts
            </button>
          </div>

          {parseFeedback && (
            <div className="p-4 bg-white border-2 border-burgundy font-sans text-sm space-y-2.5">
              <div className="space-y-1">
                <p className="font-semibold text-ink">
                  Added {parseFeedback.added} contact{parseFeedback.added === 1 ? '' : 's'}
                  {parseFeedback.duplicates > 0
                    ? ` (${parseFeedback.duplicates} duplicate${parseFeedback.duplicates === 1 ? '' : 's'} merged)`
                    : ''}.
                </p>
                <p className="text-xs text-ink/70">
                  {syncState === 'saving'
                    ? 'Saving your list to the website now...'
                    : syncState === 'error'
                    ? 'Could not sync to the website yet — tap Retry Sync below.'
                    : `All ${guests.length} contacts are saved on the website and ready below in Step 03 (and on your phone).`}
                </p>
                {parseFeedback.invalid.length > 0 && (
                  <p className="text-xs text-burgundy">
                    Skipped {parseFeedback.invalid.length} line{parseFeedback.invalid.length === 1 ? '' : 's'} without a valid phone number.
                  </p>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                {guests.length > 0 && (
                  <button
                    type="button"
                    onClick={scrollToQueue}
                    className="inline-flex items-center gap-2 px-4 py-2 min-h-[40px] bg-burgundy text-white text-xs font-display font-bold uppercase tracking-wider hover:bg-ink transition-colors cursor-pointer"
                  >
                    <ArrowDown size={14} />
                    <span>View {guests.length} Contacts in Queue</span>
                  </button>
                )}
                {syncState === 'error' && (
                  <button
                    type="button"
                    onClick={() => void persistToServer(guests, sentIds, template)}
                    className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] border border-burgundy text-burgundy text-xs font-display font-bold uppercase tracking-wider hover:bg-burgundy hover:text-white transition-colors cursor-pointer"
                  >
                    <Cloud size={13} />
                    <span>Retry Sync</span>
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Add Single Guest Manually */}
          <form onSubmit={handleAddManual} className="pt-4 border-t border-ink/15 space-y-3">
            <p className="font-sans text-sm font-semibold text-ink">Add one guest manually</p>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <input
                type="text"
                value={manualName}
                onChange={(e) => setManualName(e.target.value)}
                placeholder="Guest or Party Name"
                className="px-3.5 py-2.5 min-h-[44px] bg-white border border-ink/30 focus:border-burgundy outline-none font-sans text-sm"
              />
              <input
                type="tel"
                value={manualPhone}
                onChange={(e) => setManualPhone(e.target.value)}
                placeholder="Phone (e.g. 240-555-0199)"
                className="px-3.5 py-2.5 min-h-[44px] bg-white border border-ink/30 focus:border-burgundy outline-none font-sans text-sm"
              />
              <input
                type="email"
                value={manualEmail}
                onChange={(e) => setManualEmail(e.target.value)}
                placeholder="Email (optional, to match replies)"
                className="px-3.5 py-2.5 min-h-[44px] bg-white border border-ink/30 focus:border-burgundy outline-none font-sans text-sm"
              />
              <select
                value={manualSeats}
                onChange={(e) => setManualSeats(parseInt(e.target.value, 10))}
                aria-label="Reserved seats"
                className="px-3.5 py-2.5 min-h-[44px] bg-white border border-ink/30 focus:border-burgundy outline-none font-sans text-sm"
              >
                {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                  <option key={n} value={n}>
                    {n} {n === 1 ? 'Reserved Seat' : 'Reserved Seats'}
                  </option>
                ))}
              </select>
            </div>
            {manualError && <p className="text-xs font-sans text-burgundy font-semibold">{manualError}</p>}
            <button
              type="submit"
              className="inline-flex items-center gap-2 px-5 py-2.5 min-h-[44px] border-2 border-ink bg-white text-xs font-display font-bold uppercase tracking-wider hover:bg-ink hover:text-white transition-colors cursor-pointer"
            >
              <Plus size={14} />
              Add Contact
            </button>
          </form>
        </div>

        {/* Step 2: Customize Text Message & Preview */}
        <div className="border-2 border-ink bg-white p-6 sm:p-8 space-y-6">
          <div className="border-b border-ink/15 pb-4">
            <span className="text-xs font-display font-black uppercase tracking-[0.35em] text-burgundy block mb-1">
              Step 02
            </span>
            <h3 className="text-2xl font-serif uppercase text-ink">
              Customize Reminder Text
            </h3>
          </div>

          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              onClick={() => setTemplate(DEFAULT_TEMPLATE)}
              className="px-3 py-2 min-h-[38px] border border-ink/30 bg-cream text-xs font-sans font-semibold hover:border-burgundy hover:text-burgundy transition-colors cursor-pointer"
            >
              Availability Reminder Template
            </button>
            <button
              type="button"
              onClick={() => setTemplate(WEBSITE_ONLY_TEMPLATE)}
              className="px-3 py-2 min-h-[38px] border border-ink/30 bg-cream text-xs font-sans font-semibold hover:border-burgundy hover:text-burgundy transition-colors cursor-pointer"
            >
              Website Link Only Template
            </button>
          </div>

          <div className="space-y-2">
            <label htmlFor="sms-template" className="block font-sans text-sm font-semibold text-ink">
              Message Text
            </label>
            <textarea
              id="sms-template"
              value={template}
              onChange={(e) => setTemplate(e.target.value)}
              rows={6}
              className="w-full p-4 bg-cream border border-ink/30 focus:border-burgundy outline-none font-sans text-sm leading-relaxed"
            />
            <p className="text-xs font-sans text-ink/60 leading-relaxed">
              Smart tags automatically filled per guest:{' '}
              <code className="bg-cream px-1 border border-ink/15">{'{name}'}</code>,{' '}
              <code className="bg-cream px-1 border border-ink/15">{'{link}'}</code> (personal locked-seat availability link),{' '}
              <code className="bg-cream px-1 border border-ink/15">{'{website}'}</code> ({cleanWebsiteUrl}),{' '}
              <code className="bg-cream px-1 border border-ink/15">{'{deadline}'}</code>.
            </p>
          </div>

          {/* Save the Date Flyer Attachment & Live Preview */}
          <div className="border-t border-ink/15 pt-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p className="text-xs uppercase tracking-wider font-display font-bold text-[#8A6B2F] flex items-center gap-1.5">
                  <ImageIcon size={14} className="text-burgundy" />
                  <span>Save the Date Flyer + Text Preview</span>
                </p>
                <p className="text-xs font-sans text-ink/65 mt-0.5">
                  Preview for {previewGuest.name || 'First Guest'} · Link automatically shows the flyer in iMessage, Android &amp; WhatsApp
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopyFlyerImage()}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] border border-ink/30 bg-cream text-xs font-sans font-semibold hover:border-burgundy hover:text-burgundy transition-colors cursor-pointer"
                >
                  {copiedFlyer ? <Check size={13} className="text-green-700" /> : <Copy size={13} />}
                  <span>{copiedFlyer ? 'Flyer Copied' : 'Copy Flyer'}</span>
                </button>
                <button
                  type="button"
                  onClick={handleDownloadFlyer}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 min-h-[36px] border border-ink/30 bg-white text-xs font-sans font-semibold hover:border-burgundy hover:text-burgundy transition-colors cursor-pointer"
                >
                  <Download size={13} />
                  <span>Save Flyer</span>
                </button>
              </div>
            </div>

            <div className="bg-cream border border-ink/20 p-4 space-y-3">
              <div className="max-w-[240px] mx-auto border border-gold bg-white p-1.5 shadow-sm">
                <img
                  src={FLYER_IMAGE_PATH}
                  alt="Save the Date Flyer — Jenneba & Troy, September 11, 2027"
                  className="w-full h-auto block"
                />
                <div className="pt-2 px-1 text-left">
                  <p className="text-[11px] font-sans font-bold text-ink truncate">
                    Save the Date: Jenneba &amp; Troy | September 11, 2027
                  </p>
                  <p className="text-[10px] font-sans text-ink/60 truncate">
                    {cleanWebsiteUrl.replace(/^https?:\/\//i, '')}
                  </p>
                </div>
              </div>
              <div className="bg-white border border-ink/15 p-3.5 font-sans text-sm text-ink whitespace-pre-wrap break-words leading-relaxed">
                {buildPersonalizedMessage(previewGuest)}
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Step 3: Tap-to-Text Guest Queue */}
      <div ref={queueSectionRef} className="border-2 border-ink bg-white p-6 sm:p-8 space-y-6 scroll-mt-24">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 border-b border-ink/15 pb-5">
          <div>
            <span className="text-xs font-display font-black uppercase tracking-[0.35em] text-burgundy block mb-1">
              Step 03
            </span>
            <h3 className="text-2xl sm:text-3xl font-serif uppercase text-ink flex items-center gap-2.5">
              <Users size={22} className="text-burgundy shrink-0" />
              <span>Tap-to-Send Queue ({filteredGuests.length})</span>
            </h3>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {onRefreshResponses && (
              <button
                type="button"
                onClick={onRefreshResponses}
                disabled={refreshingResponses}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] border border-ink bg-white text-xs font-sans font-semibold uppercase tracking-wider hover:bg-cream transition-colors disabled:opacity-50 cursor-pointer"
              >
                <RefreshCw size={13} className={refreshingResponses ? 'animate-spin' : ''} />
                <span>{refreshingResponses ? 'Refreshing...' : 'Refresh Replies'}</span>
              </button>
            )}
            {textedCount > 0 && (
              <button
                type="button"
                onClick={() => {
                  setSentIds([]);
                  if (passcode) {
                    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
                    skipNextAutoSaveRef.current = true;
                    void persistToServer(guests, [], template);
                  }
                }}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] border border-ink/30 bg-cream text-xs font-sans font-semibold uppercase tracking-wider hover:border-burgundy hover:text-burgundy transition-colors cursor-pointer"
              >
                <RotateCcw size={13} />
                Reset Sent ({textedCount})
              </button>
            )}
            {guests.length > 0 && (
              <button
                type="button"
                onClick={() => {
                  setGuests([]);
                  setSentIds([]);
                  setParseFeedback(null);
                  if (passcode) {
                    if (saveTimerRef.current) window.clearTimeout(saveTimerRef.current);
                    skipNextAutoSaveRef.current = true;
                    void persistToServer([], [], template);
                  }
                }}
                className="px-3.5 py-2 min-h-[40px] border border-burgundy/40 text-xs font-sans font-semibold uppercase tracking-wider text-burgundy hover:bg-burgundy hover:text-white transition-colors cursor-pointer"
              >
                Clear List
              </button>
            )}
          </div>
        </div>

        {/* Filter & Search Bar */}
        {guests.length > 0 && (
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
            <div className="flex flex-wrap gap-2">
              {[
                {
                  key: 'needs_reminder' as const,
                  label: `Needs Reminder (${needsReminderCount})`,
                },
                {
                  key: 'unanswered' as const,
                  label: `Haven't Replied (${guests.length - repliedCount})`,
                },
                {
                  key: 'replied' as const,
                  label: `Already Replied (${repliedCount})`,
                },
                {
                  key: 'sent' as const,
                  label: `Texted (${textedCount})`,
                },
                { key: 'all' as const, label: `All (${guests.length})` },
              ].map((tab) => (
                <button
                  key={tab.key}
                  type="button"
                  onClick={() => setFilterMode(tab.key)}
                  className={`px-3.5 py-2 min-h-[40px] text-xs font-sans font-semibold uppercase tracking-wider border transition-colors cursor-pointer ${
                    filterMode === tab.key
                      ? 'bg-burgundy text-white border-burgundy'
                      : 'bg-cream text-ink border-ink/25 hover:border-ink'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="relative min-w-[220px]">
              <Search size={15} className="absolute left-3 top-1/2 -translate-y-1/2 text-ink/45" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search guest or phone..."
                className="w-full pl-9 pr-3 py-2 min-h-[40px] bg-cream border border-ink/25 focus:border-burgundy outline-none text-sm font-sans"
              />
            </div>
          </div>
        )}

        {shareFeedback && (
          <div className="p-4 bg-cream border border-burgundy font-sans text-sm text-ink leading-relaxed flex items-start justify-between gap-3">
            <span>{shareFeedback}</span>
            <button
              type="button"
              onClick={() => setShareFeedback('')}
              className="text-xs font-semibold uppercase tracking-wider text-burgundy hover:underline shrink-0 cursor-pointer"
            >
              Dismiss
            </button>
          </div>
        )}

        {/* Guest Cards */}
        {guests.length === 0 ? (
          <div className="py-10 px-4 text-center border border-dashed border-ink/25 bg-cream/60 font-sans">
            <p className="text-base text-ink/75 mb-1">
              {syncState === 'loading' ? 'Loading your saved contact list...' : 'No phone contacts uploaded yet.'}
            </p>
            <p className="text-sm text-ink/55">
              Upload your CSV once on your computer—your list saves to the website automatically so you can open this page on your phone and tap to text.
            </p>
          </div>
        ) : filteredGuests.length === 0 ? (
          <div className="py-8 px-4 text-center border border-ink/15 bg-cream/50 font-sans text-sm text-ink/70">
            {filterMode === 'needs_reminder' ? (
              <>
                Everyone who hasn&apos;t replied has already been texted! Switch to{' '}
                <strong>Already Replied ({repliedCount})</strong> or <strong>All ({guests.length})</strong> to review everyone.
              </>
            ) : (
              <>
                No guests match this filter. Switch to <strong>All ({guests.length})</strong> to view everyone.
              </>
            )}
          </div>
        ) : (
          <div className="divide-y divide-ink/15 border border-ink/15">
            {filteredGuests.map((guest) => {
              const isSent = sentSet.has(guest.id);
              const guestReply = getGuestReply(guest);
              const replyLabel = guestReply
                ? guestReply.status === 'yes'
                  ? 'Replied: Available'
                  : guestReply.status === 'maybe'
                  ? 'Replied: Not Sure'
                  : 'Replied: Unable to Attend'
                : null;
              const smsBody = buildPersonalizedMessage(guest);
              const smsHref = buildSmsHref(guest.phone, smsBody);
              const whatsappHref = buildWhatsAppHref(guest.phone, smsBody);

              return (
                <div
                  key={guest.id}
                  className={`p-4 sm:p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-4 transition-colors ${
                    isSent ? 'bg-cream/50' : 'bg-white'
                  }`}
                >
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        value={guest.name}
                        onChange={(e) => updateGuestName(guest.id, e.target.value)}
                        placeholder="Guest Name"
                        aria-label={`Guest name for ${guest.phone}`}
                        className="font-serif text-lg text-ink bg-transparent border-b border-transparent focus:border-burgundy hover:border-ink/20 outline-none max-w-xs"
                      />
                      {replyLabel && (
                        <span className="text-[11px] font-sans font-semibold uppercase tracking-wider px-2 py-0.5 bg-cream border border-[#8A6B2F] text-[#8A6B2F]">
                          {replyLabel}
                        </span>
                      )}
                      {isSent && (
                        <span className="inline-flex items-center gap-1 text-[11px] font-sans font-semibold uppercase tracking-wider text-green-700">
                          <CheckCircle2 size={13} />
                          Texted
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs sm:text-sm font-sans text-ink/70">
                      <span className="font-semibold text-ink tabular-nums">
                        {formatDisplayPhone(guest.phone)}
                      </span>
                      {guest.email && <span className="truncate">{guest.email}</span>}
                      <select
                        value={guest.partySize}
                        onChange={(e) => updateGuestSeats(guest.id, parseInt(e.target.value, 10))}
                        aria-label={`Reserved seats for ${guest.name || guest.phone}`}
                        className="px-2 py-1 bg-cream border border-ink/25 text-xs font-semibold text-ink focus:border-burgundy outline-none"
                      >
                        {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((n) => (
                          <option key={n} value={n}>
                            {n} {n === 1 ? 'Seat' : 'Seats'}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>

                  {/* Action Buttons */}
                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    <a
                      href={smsHref}
                      onClick={() => markSent(guest.id)}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2.5 min-h-[44px] bg-burgundy text-white text-xs font-display font-bold uppercase tracking-wider hover:bg-ink transition-colors"
                    >
                      <MessageSquare size={14} />
                      <span>Send Text</span>
                    </a>

                    <button
                      type="button"
                      disabled={sharingId === guest.id}
                      onClick={() => void handleShareWithFlyer(guest)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] border-2 border-burgundy bg-cream text-burgundy text-xs font-display font-bold uppercase tracking-wider hover:bg-burgundy hover:text-white transition-colors disabled:opacity-50 cursor-pointer"
                    >
                      <Share2 size={13} />
                      <span>{sharingId === guest.id ? 'Opening...' : 'Text w/ Flyer'}</span>
                    </button>

                    <a
                      href={whatsappHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() => markSent(guest.id)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] border border-ink bg-white text-ink text-xs font-display font-bold uppercase tracking-wider hover:bg-cream transition-colors"
                    >
                      <span>WhatsApp</span>
                      <ExternalLink size={13} />
                    </a>

                    <button
                      type="button"
                      onClick={() => handleCopyText(guest)}
                      className="inline-flex items-center justify-center gap-1.5 px-3.5 py-2.5 min-h-[44px] border border-ink/30 bg-cream text-ink text-xs font-sans font-semibold uppercase tracking-wider hover:border-ink transition-colors cursor-pointer"
                    >
                      {copiedId === guest.id ? (
                        <>
                          <Check size={14} className="text-green-700" />
                          <span>Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy size={14} />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      onClick={() => toggleSent(guest.id)}
                      className="px-3 py-2.5 min-h-[44px] text-xs font-sans font-semibold text-ink/65 hover:text-burgundy underline cursor-pointer"
                    >
                      {isSent ? 'Undo' : 'Mark Sent'}
                    </button>

                    <button
                      type="button"
                      onClick={() => removeGuest(guest.id)}
                      aria-label={`Remove ${guest.name || guest.phone}`}
                      className="p-2 min-h-[44px] min-w-[40px] flex items-center justify-center text-ink/40 hover:text-burgundy transition-colors cursor-pointer"
                    >
                      <Trash2 size={15} />
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
