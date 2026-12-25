/**
 * Screen 11: Platform Super Admin Console
 * Operational controls: Tenant directory, durable provisioning queue recovery, and webhook logs.
 */

import React, { memo, useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { formatMinorCurrency, getStatusTextMeta } from '../../lib/design-tokens';
import { PhraseConfirmModal, PhraseConfirmConfig } from '../common/PhraseConfirmModal';
import { PlatformConfig } from '../../types';
import {
  ShieldAlert,
  Server,
  RefreshCw,
  CheckCircle2,
  AlertTriangle,
  Building2,
  History,
  Activity,
  Globe,
  Megaphone,
  Check,
  Eye,
  Sparkles,
  QrCode,
  TrendingUp,
  BarChart3,
  IndianRupee,
  ReceiptText,
  Inbox,
  Trash2,
  Pencil,
  Plus,
  UserPlus,
  CalendarClock,
  X,
} from 'lucide-react';
import { ImageUploadPicker } from '../common/ImageUploadPicker';
import { api, apiRequest } from '../../lib/api';

/**
 * What each console section is FOR — shown as a one-line explainer above the
 * active tab so an operator always knows what a screen does before using it.
 */
const TAB_HELP: Record<string, { title: string; purpose: string }> = {
  SIGNUPS: { title: 'Signups', purpose: 'Every restaurant that signed up — exact date and time, owner details, plan, usage and status. Suspend an account or delete a workspace from here.' },
  PROVISIONING: { title: 'Provisioning Queue', purpose: 'Automatic workspace creation jobs. If a restaurant could not be set up, the failed job stays here and can be retried.' },
  PAYMENTS: { title: 'Manual QR Payments', purpose: 'Owner paid by UPI QR and sent a screenshot. Approve to activate their subscription, or reject with a reason.' },
  TENANTS: { title: 'Tenant Directory', purpose: 'The full list of restaurant workspaces. Assign plans, issue invoices and delete a workspace.' },
  PLANS: { title: 'Plans & Pricing', purpose: 'Create and edit the subscription plans (Growth, Professional) shown on the public pricing page.' },
  AUDIT: { title: 'Audit Trail', purpose: 'Every sensitive action taken on the platform — who did it, when and what changed.' },
  CMS: { title: 'Website CMS', purpose: 'Edit the public marketing site: support email, phone, hours, address, announcements and reviews.' },
  INBOX: { title: 'Inbox & Reviews', purpose: 'Guest messages from the contact form and public reviews. Reply, publish, hide or delete.' },
  TESTS: { title: 'Health Probes', purpose: 'Live checks that run against the running server to prove each area of the platform works.' },
  DATA: { title: 'Data & Recovery', purpose: 'Backup, restore and wipe platform data. Destructive actions here always take a backup first.' },
  ANALYTICS: { title: 'Analytics', purpose: 'Platform-wide growth numbers: signups, active restaurants, orders and revenue across all tenants.' },
  REVENUE: { title: 'Revenue', purpose: 'Money in: paid invoices, monthly recurring revenue, refunds and outstanding amounts.' },
  HEALTH: { title: 'Tenant Health', purpose: 'Per-restaurant health score — data volume, last activity and anything that looks wrong.' },
  FLAGS: { title: 'Feature Flags', purpose: 'Turn platform features on or off for the whole system or for a single restaurant.' },
  TICKETS: { title: 'Support Tickets', purpose: 'Support requests raised by restaurant owners, with a place to track status.' },
  RECON: { title: 'Billing Recon', purpose: 'Compare invoices against subscriptions to find mismatches before they become disputes.' },
  USAGE: { title: 'Usage Analytics', purpose: 'Which features restaurants actually use, so you know what to build next.' },
  BACKUPS: { title: 'Backups', purpose: 'Every stored backup file. Create one on demand or restore the platform from a point in time.' },
  RATELIMITS: { title: 'Rate Limits', purpose: 'API throttling rules per route — used to protect the server from abuse.' },
  IMPERSONATE: { title: 'Impersonate', purpose: 'Open a restaurant as if you were the owner, to reproduce and fix a problem they report.' },
  CHANGELOG: { title: 'Changelog', purpose: 'Release notes shown to restaurant owners inside the app.' },
  DOMAINS: { title: 'Custom Domains & White-label', purpose: 'Point a restaurant’s own domain at their QR menu, and enable white-label branding.' },
};

/**
 * Live health probe: a real HTTP GET against an existing platform endpoint.
 * "Pass" means the endpoint answered with a structurally valid response —
 * measured latency is reported honestly; nothing here is simulated.
 */
type HealthProbe = {
  id: string;
  label: string;
  path: string;
  /** Returns a failure reason, or null when the live response is valid. */
  inspect: (data: any) => string | null;
};

type ProbeResult = HealthProbe & { status: 'PASS' | 'FAIL'; latencyMs: number; detail?: string };

const expectArray = (data: any): string | null => (Array.isArray(data) ? null : 'Expected an array response');

const HEALTH_PROBES: HealthProbe[] = [
  { id: 'health', label: 'Platform health', path: '/admin/health', inspect: (d) => (d?.status === 'HEALTHY' ? null : `Expected status HEALTHY, received ${d?.status ?? 'unknown'}`) },
  { id: 'analytics', label: 'Analytics aggregation', path: '/admin/analytics', inspect: (d) => (d?.totals ? null : 'Response is missing the totals block') },
  { id: 'jobs', label: 'Provisioning queue readable', path: '/admin/provisioning/jobs', inspect: expectArray },
  { id: 'audit', label: 'Audit trail readable', path: '/admin/audit?limit=5', inspect: expectArray },
  { id: 'subscriptions', label: 'Subscription billing records readable', path: '/admin/subscriptions', inspect: expectArray },
  { id: 'tenants', label: 'Tenant registry readable', path: '/admin/tenants', inspect: expectArray },
  { id: 'platformConfig', label: 'Platform CMS settings readable', path: '/admin/platform-config', inspect: (d) => (d && typeof d === 'object' && !Array.isArray(d) ? null : 'Expected a settings object') },
  { id: 'plans', label: 'Public plan catalog reachable', path: '/plans', inspect: expectArray },
];

/**
 * Live review-window countdown. Owns its own 1 Hz ticker so only this tiny
 * node re-renders every second instead of the whole ~1000-line console.
 */
const LiveClock = memo(function LiveClock({ expiresAt }: { expiresAt?: string | null }) {
  const [now, setNow] = useState<number>(() => Date.now());

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);

  const remaining = expiresAt ? Math.max(0, Date.parse(expiresAt) - now) : 0;
  const hours = Math.floor(remaining / 3600000).toString().padStart(2, '0');
  const minutes = Math.floor((remaining % 3600000) / 60000).toString().padStart(2, '0');

  return (
    <p className="text-amber-800 font-semibold">
      Review window remaining: {hours}h {minutes}m
    </p>
  );
});

/** Signup timestamps are stored in ISO (UTC). Show them in the operator's local time. */
function formatSignupDateTime(value?: string | null): string {
  if (!value) return '—';
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}, ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function SuperAdminConsole() {
  const {
    provisioningJobs,
    retryProvisioningJob,
    auditEvents,
    platformConfig,
    updatePlatformConfig,
  } = useStore();

  const [activeTab, setActiveTab] = useState<'SIGNUPS' | 'PROVISIONING' | 'PAYMENTS' | 'TENANTS' | 'PLANS' | 'AUDIT' | 'CMS' | 'INBOX' | 'TESTS' | 'DATA' | 'ANALYTICS' | 'REVENUE' | 'HEALTH' | 'FLAGS' | 'TICKETS' | 'RECON' | 'USAGE' | 'BACKUPS' | 'RATELIMITS' | 'IMPERSONATE' | 'CHANGELOG' | 'DOMAINS'>('SIGNUPS');
  const [platformAnalytics, setPlatformAnalytics] = useState<Awaited<ReturnType<typeof api.getPlatformAnalytics>> | null>(null);
  // Signups ledger — every signup with date + time, full details, suspend/delete actions.
  const [signupsData, setSignupsData] = useState<any>(null);
  const [signupsLoading, setSignupsLoading] = useState(false);
  const [signupFilter, setSignupFilter] = useState<'ALL' | 'ACTIVE' | 'SUSPENDED' | 'PENDING'>('ALL');
  const [signupSearch, setSignupSearch] = useState('');
  const [signupDetail, setSignupDetail] = useState<any | null>(null);
  const [signupBusyId, setSignupBusyId] = useState<string | null>(null);
  const [signupMessage, setSignupMessage] = useState<string | null>(null);
  // Super Admin Feature Pack state
  const [revenueData, setRevenueData] = useState<any>(null);
  const [tenantHealthData, setTenantHealthData] = useState<any>(null);
  const [featureFlags, setFeatureFlags] = useState<any[]>([]);
  const [supportTickets, setSupportTickets] = useState<any[]>([]);
  const [billingRecon, setBillingRecon] = useState<any>(null);
  const [usageData, setUsageData] = useState<any>(null);
  const [backups, setBackups] = useState<any[]>([]);
  const [rateLimits, setRateLimits] = useState<any>(null);
  const [changelog, setChangelog] = useState<any[]>([]);
  const [tenantDomains, setTenantDomains] = useState<any[]>([]);
  // In-app editor for a tenant's custom domain + white-label flag (replaces prompt/confirm).
  const [domainEditor, setDomainEditor] = useState<{ tenantId: string; name: string; slug: string; customDomain: string; whiteLabel: boolean } | null>(null);
  const [domainEditorBusy, setDomainEditorBusy] = useState(false);
  const [domainEditorError, setDomainEditorError] = useState<string | null>(null);
  const [analyticsLoading, setAnalyticsLoading] = useState(false);
  const [manualPayments, setManualPayments] = useState<any[]>([]);
  const [platformTenants, setPlatformTenants] = useState<any[]>([]);
  const [platformUsers, setPlatformUsers] = useState<any[]>([]);
  const [platformHealth, setPlatformHealth] = useState<any | null>(null);
  const [dataBusy, setDataBusy] = useState(false);
  const [dataMessage, setDataMessage] = useState<string | null>(null);
  const [paymentsLoading, setPaymentsLoading] = useState(false);
  const [paymentsError, setPaymentsError] = useState<string | null>(null);
  const [paymentActionId, setPaymentActionId] = useState<string | null>(null);
  const [manualUpiId, setManualUpiId] = useState('');
  const [manualQrImage, setManualQrImage] = useState('');
  const [settingsLoading, setSettingsLoading] = useState(false);
  const [settingsSaving, setSettingsSaving] = useState(false);
  const [settingsMessage, setSettingsMessage] = useState<string | null>(null);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);

  // Tenant invoices — browse issued tax invoices and edit their details
  // (GET /admin/invoices · PUT /admin/invoices/:id, both audit-logged server-side).
  const [invoiceTenant, setInvoiceTenant] = useState<any | null>(null);
  const [tenantInvoices, setTenantInvoices] = useState<any[] | null>(null); // null = loading
  const [invoiceEdit, setInvoiceEdit] = useState<any | null>(null); // row being edited (draft copy)
  const [invoiceSaving, setInvoiceSaving] = useState(false);
  const [invoiceError, setInvoiceError] = useState<string | null>(null);
  const [invoiceSaved, setInvoiceSaved] = useState<string | null>(null);

  // Server-backed operational state — every figure shown in this console comes
  // from the platform API (queue, audit trail, billing, CMS config, probes).
  const [queueJobs, setQueueJobs] = useState<any[] | null>(null);
  const [queueLoading, setQueueLoading] = useState(false);
  const [queueError, setQueueError] = useState<string | null>(null);
  const [queueFetchedAt, setQueueFetchedAt] = useState<string | null>(null);
  const [retryError, setRetryError] = useState<string | null>(null);
  const [auditEventsRemote, setAuditEventsRemote] = useState<any[] | null>(null);
  const [auditLoading, setAuditLoading] = useState(false);
  const [auditError, setAuditError] = useState<string | null>(null);
  const [billingSubs, setBillingSubs] = useState<any[] | null>(null);
  const [billingLoading, setBillingLoading] = useState(true);
  const [billingError, setBillingError] = useState<string | null>(null);
  const [cmsLoading, setCmsLoading] = useState(true);
  const [cmsSaving, setCmsSaving] = useState(false);
  const [cmsLoadError, setCmsLoadError] = useState<string | null>(null);
  const [cmsSaveError, setCmsSaveError] = useState<string | null>(null);
  const [cmsPersistedAt, setCmsPersistedAt] = useState<string | null>(null);
  // Website inbox (contact form submissions) + public reviews — both server-backed.
  const [inboxContacts, setInboxContacts] = useState<any[] | null>(null);
  const [inboxReviews, setInboxReviews] = useState<any[] | null>(null);
  const [inboxLoading, setInboxLoading] = useState(false);
  const [inboxError, setInboxError] = useState<string | null>(null);
  const [inboxMessage, setInboxMessage] = useState<string | null>(null);
  const [inboxBusyId, setInboxBusyId] = useState<string | null>(null);
  // Deleting a customer message or a public review is irreversible, so the first
  // click only arms the button and the second one performs the delete.
  const [inboxConfirmId, setInboxConfirmId] = useState<string | null>(null);
  const [reviewEditorOpen, setReviewEditorOpen] = useState(false);
  const [reviewEditorId, setReviewEditorId] = useState<string | null>(null);
  const [reviewForm, setReviewForm] = useState({ name: '', rating: 5, comment: '' });
  const [reviewSaving, setReviewSaving] = useState(false);
  const [reviewFormError, setReviewFormError] = useState<string | null>(null);
  const [probes, setProbes] = useState<ProbeResult[]>([]);
  const [probesRunning, setProbesRunning] = useState(false);
  const [probesRanAt, setProbesRanAt] = useState<string | null>(null);

  // Plan catalog management (Plans tab) — server-backed, durable, audit-logged.
  const [platformPlans, setPlatformPlans] = useState<any[] | null>(null);
  const [plansLoading, setPlansLoading] = useState(false);
  const [plansError, setPlansError] = useState<string | null>(null);
  const [plansMessage, setPlansMessage] = useState<string | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const [editingPlanId, setEditingPlanId] = useState<string | null>(null); // null + editor open = create
  const [planEditorOpen, setPlanEditorOpen] = useState(false);
  const [planForm, setPlanForm] = useState({
    id: '',
    name: '',
    badge: '',
    description: '',
    monthlyRupees: '',
    annualRupees: '',
    maxOutlets: '1',
    maxStaff: '3',
    kdsStationsLimit: '1',
    inventoryTier: 'BASIC',
    reportsTier: 'DAILY',
    features: '',
    recommended: false,
  });

  // Platform Website CMS State
  const [cmsBrandName, setCmsBrandName] = useState(platformConfig.brandName);
  const [cmsTagline, setCmsTagline] = useState(platformConfig.tagline);
  const [cmsHeadline, setCmsHeadline] = useState(platformConfig.headline);
  const [cmsSubtitle, setCmsSubtitle] = useState(platformConfig.description);
  const [cmsHeroImage, setCmsHeroImage] = useState(platformConfig.heroImageUrl);
  const [cmsBadge, setCmsBadge] = useState(platformConfig.badgeText);
  const [cmsAnnouncement, setCmsAnnouncement] = useState(platformConfig.announcement || '');
  const [cmsAnnouncementActive, setCmsAnnouncementActive] = useState(platformConfig.announcementActive);
  const [cmsCtaText, setCmsCtaText] = useState(platformConfig.ctaText);
  const [cmsOffer, setCmsOffer] = useState(platformConfig.promotionalOffer || '');
  const [cmsComparisonMatrix, setCmsComparisonMatrix] = useState(platformConfig.comparisonMatrixJson || '');
  const [cmsSupportEmail, setCmsSupportEmail] = useState(platformConfig.supportEmail);
  const [cmsSupportPhone, setCmsSupportPhone] = useState(platformConfig.supportPhone);
  const [cmsSupportHours, setCmsSupportHours] = useState(platformConfig.supportHours || 'Mon–Sat, 9:30 AM – 6:30 PM IST');
  const [cmsSupportOffice, setCmsSupportOffice] = useState(platformConfig.supportOffice || 'Ambikapur, Chhattisgarh, India');
  const [cmsStat1Label, setCmsStat1Label] = useState(platformConfig.stat1Label);
  const [cmsStat1Val, setCmsStat1Val] = useState(platformConfig.stat1Value);
  const [cmsStat2Label, setCmsStat2Label] = useState(platformConfig.stat2Label);
  const [cmsStat2Val, setCmsStat2Val] = useState(platformConfig.stat2Value);
  const [cmsStat3Label, setCmsStat3Label] = useState(platformConfig.stat3Label);
  const [cmsStat3Val, setCmsStat3Val] = useState(platformConfig.stat3Value);
  const [cmsSavedToast, setCmsSavedToast] = useState(false);

  /** Loads the persisted provisioning queue from the platform API. */
  const refreshQueue = async (opts?: { silent?: boolean }) => {
    if (!opts?.silent) setQueueLoading(true);
    try {
      const jobs = await api.adminJobs();
      setQueueJobs(jobs);
      setQueueError(null);
      setQueueFetchedAt(new Date().toISOString());
    } catch (e: any) {
      setQueueError(e?.message || 'Could not load the provisioning queue from the server.');
    } finally {
      if (!opts?.silent) setQueueLoading(false);
    }
  };

  /** Loads persisted audit events; local session events merge in as fallback. */
  const refreshAudit = async () => {
    setAuditLoading(true);
    try {
      setAuditEventsRemote(await api.adminAudit(100));
      setAuditError(null);
    } catch (e: any) {
      setAuditError(e?.message || 'Could not load the audit trail from the server.');
    } finally {
      setAuditLoading(false);
    }
  };

  const refreshInbox = async () => {
    setInboxLoading(true);
    setInboxError(null);
    setInboxConfirmId(null);
    try {
      const [contacts, reviews] = await Promise.all([
        api.adminPlatformContacts(),
        api.adminPlatformReviews(),
      ]);
      setInboxContacts(Array.isArray(contacts) ? contacts : []);
      setInboxReviews(Array.isArray(reviews) ? reviews : []);
    } catch (e: any) {
      setInboxError(e?.message || 'Could not load the website inbox from the server.');
    } finally {
      setInboxLoading(false);
    }
  };

  const openReviewEditor = (review?: any) => {
    setReviewFormError(null);
    if (review) {
      setReviewEditorId(review.id);
      setReviewForm({ name: review.name || '', rating: Number(review.rating) || 5, comment: review.comment || '' });
    } else {
      setReviewEditorId(null);
      setReviewForm({ name: '', rating: 5, comment: '' });
    }
    setReviewEditorOpen(true);
  };

  const saveReview = async (e: React.FormEvent) => {
    e.preventDefault();
    if (reviewSaving) return;
    const name = reviewForm.name.trim();
    if (!name) { setReviewFormError('A reviewer name is required.'); return; }
    setReviewSaving(true);
    setReviewFormError(null);
    try {
      if (reviewEditorId) {
        await api.adminUpdatePlatformReview(reviewEditorId, {
          name,
          rating: reviewForm.rating,
          comment: reviewForm.comment.trim(),
        });
        setInboxMessage('Review updated.');
      } else {
        await api.adminCreatePlatformReview({
          name,
          rating: reviewForm.rating,
          comment: reviewForm.comment.trim(),
        });
        setInboxMessage('Review created.');
      }
      setReviewEditorOpen(false);
      setReviewEditorId(null);
      setReviewForm({ name: '', rating: 5, comment: '' });
      await refreshInbox();
    } catch (err: any) {
      setReviewFormError(err?.message || 'Could not save the review.');
    } finally {
      setReviewSaving(false);
    }
  };

  const deleteReview = async (id: string) => {
    if (inboxConfirmId !== id) {
      setInboxConfirmId(id);
      setInboxError(null);
      setInboxMessage('Click Delete again to remove this review.');
      return;
    }
    setInboxConfirmId(null);
    setInboxBusyId(id);
    setInboxMessage(null);
    try {
      await api.adminDeletePlatformReview(id);
      setInboxMessage('Review deleted.');
      await refreshInbox();
    } catch (err: any) {
      setInboxError(err?.message || 'Could not delete the review.');
    } finally {
      setInboxBusyId(null);
    }
  };

  const deleteContact = async (id: string) => {
    if (inboxConfirmId !== id) {
      setInboxConfirmId(id);
      setInboxError(null);
      setInboxMessage('Click Delete again to remove this message.');
      return;
    }
    setInboxConfirmId(null);
    setInboxBusyId(id);
    setInboxMessage(null);
    try {
      await api.adminDeletePlatformContact(id);
      setInboxMessage('Message deleted.');
      await refreshInbox();
    } catch (err: any) {
      setInboxError(err?.message || 'Could not delete the message.');
    } finally {
      setInboxBusyId(null);
    }
  };

  /** Copies a (partial) server PlatformConfig into the CMS form fields. */
  const applyConfigToForm = (cfg: any) => {
    if (!cfg || typeof cfg !== 'object') return;
    const str = (value: unknown, set: (v: string) => void) => { if (typeof value === 'string') set(value); };
    str(cfg.brandName, setCmsBrandName);
    str(cfg.tagline, setCmsTagline);
    str(cfg.headline, setCmsHeadline);
    str(cfg.description, setCmsSubtitle);
    str(cfg.heroImageUrl, setCmsHeroImage);
    str(cfg.badgeText, setCmsBadge);
    str(cfg.announcement, setCmsAnnouncement);
    if (typeof cfg.announcementActive === 'boolean') setCmsAnnouncementActive(cfg.announcementActive);
    str(cfg.ctaText, setCmsCtaText);
    str(cfg.promotionalOffer, setCmsOffer);
    str(cfg.comparisonMatrixJson, setCmsComparisonMatrix);
    str(cfg.supportEmail, setCmsSupportEmail);
    str(cfg.supportPhone, setCmsSupportPhone);
    if (typeof cfg.supportHours === 'string' && cfg.supportHours.trim()) setCmsSupportHours(cfg.supportHours);
    if (typeof cfg.supportOffice === 'string' && cfg.supportOffice.trim()) setCmsSupportOffice(cfg.supportOffice);
    str(cfg.stat1Label, setCmsStat1Label);
    str(cfg.stat1Value, setCmsStat1Val);
    str(cfg.stat2Label, setCmsStat2Label);
    str(cfg.stat2Value, setCmsStat2Val);
    str(cfg.stat3Label, setCmsStat3Label);
    str(cfg.stat3Value, setCmsStat3Val);
    if (typeof cfg.updatedAt === 'string') setCmsPersistedAt(cfg.updatedAt);
  };

  /**
   * Loads the persisted platform config. Before the first save the server
   * returns `{}` — the form then keeps the current in-app values and the tab
   * states plainly that nothing has been persisted yet.
   */
  const loadPlatformConfig = async () => {
    setCmsLoading(true);
    setCmsLoadError(null);
    try {
      const cfg = await api.getPlatformConfig();
      if (cfg && typeof cfg === 'object' && typeof cfg.brandName === 'string') {
        applyConfigToForm(cfg);
      } else {
        setCmsPersistedAt(null);
      }
    } catch (e: any) {
      setCmsLoadError(e?.message || 'Could not load the saved platform configuration.');
    } finally {
      setCmsLoading(false);
    }
  };

  /** Runs the live health probe list sequentially and records real latency per probe. */
  const runProbes = async () => {
    setProbesRunning(true);
    const results: ProbeResult[] = [];
    for (const probe of HEALTH_PROBES) {
      const started = performance.now();
      let result: ProbeResult;
      try {
        const data = await apiRequest<any>(probe.path);
        const latencyMs = Math.round(performance.now() - started);
        const problem = probe.inspect(data);
        result = problem
          ? { ...probe, status: 'FAIL', latencyMs, detail: problem }
          : { ...probe, status: 'PASS', latencyMs };
      } catch (e: any) {
        result = { ...probe, status: 'FAIL', latencyMs: Math.round(performance.now() - started), detail: e?.message || 'Request failed' };
      }
      results.push(result);
      setProbes([...results]);
    }
    setProbesRanAt(new Date().toISOString());
    setProbesRunning(false);
  };

  const refreshManualPayments = async () => {
    setPaymentsLoading(true);
    setPaymentsError(null);
    try { setManualPayments(await api.listManualPayments()); }
    catch (e: any) { setPaymentsError(e?.message || 'Could not load manual payment requests.'); }
    finally { setPaymentsLoading(false); }
  };

  const refreshPlatformTenants = async () => {
    setDataBusy(true); setDataMessage(null);
    try { setPlatformTenants(await api.listPlatformTenants()); }
    catch (e: any) { setDataMessage(e?.message || 'Could not load restaurant registry.'); }
    finally { setDataBusy(false); }
  };

  const refreshPlatformUsers = async () => {
    try { setPlatformUsers(await api.listPlatformUsers()); }
    catch (e: any) { /* non-fatal: accounts list is best-effort */ }
  };

  // --- Signups ledger: list + suspend + delete ---------------------------------
  const refreshSignups = async () => {
    setSignupsLoading(true);
    try {
      const raw = await api.listSignups();
      setSignupsData(raw?.data ?? raw ?? { signups: [], pendingAccounts: [] });
      setSignupMessage(null);
    } catch (e: any) {
      setSignupMessage(e?.message || 'Could not load the signups ledger.');
    } finally {
      setSignupsLoading(false);
    }
  };

  const toggleSignupSuspension = async (signup: any) => {
    const next = signup.status === 'SUSPENDED' ? 'ACTIVE' : 'SUSPENDED';
    setSignupBusyId(signup.tenantId);
    try {
      await api.setSignupStatus(signup.tenantId, next);
      setSignupMessage(`${signup.name} is now ${next === 'SUSPENDED' ? 'suspended (owners cannot sign in)' : 'active again'}.`);
      await refreshSignups();
    } catch (e: any) {
      setSignupMessage(e?.message || 'Could not update this signup.');
    } finally {
      setSignupBusyId(null);
    }
  };

  const deleteSignupRecord = (signup: any) => {
    setPhraseConfirm({
      title: `Delete ${signup.name} permanently`,
      description:
        'This removes the restaurant workspace and every record inside it (menu, orders, tables, outlets, staff, invoices). A full backup is taken first, but the workspace itself cannot be restored from the app.',
      phrase: `DELETE ${signup.slug}`,
      confirmLabel: 'Delete workspace permanently',
      run: async () => {
        setSignupBusyId(signup.tenantId);
        try {
          const result = await api.deleteSignup(signup.tenantId);
          setSignupMessage(`Deleted ${signup.name}. Backup: ${result?.backupFile || 'created'}.`);
          setSignupDetail(null);
          await refreshSignups();
        } catch (e: any) {
          setSignupMessage(e?.message || 'Could not delete this signup.');
        } finally {
          setSignupBusyId(null);
        }
      },
    });
  };

  const deletePendingAccount = (account: any) => {
    setPhraseConfirm({
      title: `Delete account ${account.email}`,
      description:
        'The account never finished onboarding, so no restaurant data is touched. A backup is taken first.',
      phrase: `DELETE ${account.email}`,
      confirmLabel: 'Delete account',
      run: async () => {
        setSignupBusyId(account.userId);
        try {
          const result = await api.deleteSignupAccount(account.userId);
          setSignupMessage(`Deleted account ${account.email}. Backup: ${result?.backupFile || 'created'}.`);
          await refreshSignups();
        } catch (e: any) {
          setSignupMessage(e?.message || 'Could not delete this account.');
        } finally {
          setSignupBusyId(null);
        }
      },
    });
  };

  // --- Typed-phrase destructive confirms (in-app dialog instead of window.prompt) ---
  const [phraseConfirm, setPhraseConfirm] = useState<PhraseConfirmConfig | null>(null);
  const [phraseBusy, setPhraseBusy] = useState(false);

  const runPhraseConfirm = async (config: PhraseConfirmConfig, phrase: string) => {
    setPhraseBusy(true);
    try {
      await config.run(phrase);
    } finally {
      setPhraseBusy(false);
      setPhraseConfirm(null);
    }
  };

  const permanentlyDeleteTenant = (tenant: any) => {
    const phrase = `DELETE ${tenant.slug}`;
    setPhraseConfirm({
      title: `Permanently delete ${tenant.name}`,
      description: 'Removes this restaurant and its workspace data. A recovery backup is created first.',
      phrase,
      confirmLabel: 'Delete restaurant',
      run: async (entered) => {
        setDataBusy(true); setDataMessage(null);
        try {
          const result = await api.deletePlatformTenant(tenant.id, entered);
          setDataMessage(`Deleted ${tenant.name}. Backup created: ${result.backupFile}`);
          await refreshPlatformTenants();
        } catch (e: any) { setDataMessage(e?.message || 'Tenant deletion failed.'); }
        finally { setDataBusy(false); }
      },
    });
  };

  // --- Assign plan modal (proper UI instead of a typed window.prompt) ---
  const [assignModalTenant, setAssignModalTenant] = useState<any>(null);
  const [assignPlans, setAssignPlans] = useState<any[]>([]);
  const [assignPlanId, setAssignPlanId] = useState<string>('');
  const [assignInterval, setAssignInterval] = useState<'MONTHLY' | 'ANNUAL'>('MONTHLY');
  const [assignBusy, setAssignBusy] = useState(false);
  const [assignResult, setAssignResult] = useState<string | null>(null);
  const [assignError, setAssignError] = useState<string | null>(null);

  const openAssignModal = async (tenant: any) => {
    setAssignModalTenant(tenant);
    setAssignResult(null);
    setAssignError(null);
    setAssignInterval(tenant?.subscription?.billingInterval === 'ANNUAL' ? 'ANNUAL' : 'MONTHLY');
    setAssignPlanId(tenant?.subscription?.planId || '');
    try { setAssignPlans(await api.listPlatformPlans()); }
    catch (e: any) { setAssignError(e?.message || 'Could not load the plan catalog.'); }
  };

  const submitAssignPlan = async () => {
    if (!assignModalTenant || !assignPlanId) return;
    setAssignBusy(true);
    setAssignError(null);
    setAssignResult(null);
    try {
      const result = await api.assignTenantSubscription(assignModalTenant.id, { planId: assignPlanId, billingInterval: assignInterval });
      setAssignResult(result.invoiceIssued
        ? `Plan assigned, tax invoice ${result.invoice.invoiceNumber} issued (PAID).`
        : 'Already active on this plan and interval — no duplicate invoice issued.');
      // refresh the tenant snapshot so the modal shows the new plan immediately
      const fresh = await api.listPlatformTenants().then((rows) => rows.find((t: any) => t.id === assignModalTenant.id));
      if (fresh) setAssignModalTenant(fresh);
      await refreshPlatformTenants();
    } catch (e: any) { setAssignError(e?.message || 'Plan assignment failed.'); }
    finally { setAssignBusy(false); }
  };

  const selectedAssignPlan = assignPlans.find((p) => p.id === assignPlanId) || null;

  const wipeAllRestaurantData = () => {
    setPhraseConfirm({
      title: 'Wipe all restaurant data',
      description: 'Removes every restaurant workspace and operational data, preserving platform admins, plans and audit history. A backup is created first.',
      phrase: 'DELETE ALL RESTAURANT DATA',
      confirmLabel: 'Wipe restaurant data',
      run: async (entered) => {
        setDataBusy(true); setDataMessage(null);
        try {
          const result = await api.wipePlatformRestaurantData(entered);
          setDataMessage(`Platform restaurant data cleared. Tenants affected: ${result.tenantsAffected}. Backup: ${result.backupFile}`);
          await refreshPlatformTenants();
        } catch (e: any) { setDataMessage(e?.message || 'Platform data wipe failed.'); }
        finally { setDataBusy(false); }
      },
    });
  };

  // ---- Plan catalog management (Plans tab) ----
  const refreshPlans = async () => {
    setPlansLoading(true); setPlansError(null);
    try { setPlatformPlans(await api.listPlatformPlans()); }
    catch (e: any) { setPlansError(e?.message || 'Could not load the plan catalog.'); }
    finally { setPlansLoading(false); }
  };

  const rupeesToMinor = (text: string): number | null => {
    const trimmed = String(text || '').trim().replace(/₹/g, '').replace(/,/g, '');
    if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
    return Math.round(parseFloat(trimmed) * 100);
  };

  const openCreatePlan = () => {
    setEditingPlanId(null);
    setPlanForm({
      id: '', name: '', badge: '', description: '',
      monthlyRupees: '', annualRupees: '',
      maxOutlets: '1', maxStaff: '3', kdsStationsLimit: '1',
      inventoryTier: 'BASIC', reportsTier: 'DAILY', features: '', recommended: false,
    });
    setPlansMessage(null);
    setPlanEditorOpen(true);
  };

  const openEditPlan = (plan: any) => {
    setEditingPlanId(plan.id);
    setPlanForm({
      id: plan.id,
      name: plan.name || '',
      badge: plan.badge || '',
      description: plan.description || '',
      monthlyRupees: plan.priceMonthlyMinor != null ? (plan.priceMonthlyMinor / 100).toString() : '',
      annualRupees: plan.priceAnnualMinor != null ? (plan.priceAnnualMinor / 100).toString() : '',
      maxOutlets: String(plan.maxOutlets ?? 1),
      maxStaff: String(plan.maxStaff ?? 3),
      kdsStationsLimit: String(plan.kdsStationsLimit ?? 1),
      inventoryTier: plan.inventoryTier || 'BASIC',
      reportsTier: plan.reportsTier || 'DAILY',
      features: Array.isArray(plan.features) ? plan.features.join(', ') : '',
      recommended: !!plan.recommended,
    });
    setPlansMessage(null);
    setPlanEditorOpen(true);
  };

  const handleSavePlan = async () => {
    setPlanBusy(true); setPlansMessage(null); setPlansError(null);
    try {
      if (!planForm.name.trim()) throw new Error("Plan name is required.");
      const monthly = rupeesToMinor(planForm.monthlyRupees);
      const annual = rupeesToMinor(planForm.annualRupees);
      if (monthly === null) throw new Error('Monthly price must be a valid amount in rupees (e.g. 1499 or 1499.50).');
      if (annual === null) throw new Error('Annual price must be a valid amount in rupees (e.g. 14990).');
      const payload: Record<string, unknown> = {
        name: planForm.name.trim(),
        badge: planForm.badge.trim() || undefined,
        description: planForm.description.trim(),
        priceMonthlyMinor: monthly,
        priceAnnualMinor: annual,
        currency: 'INR',
        maxOutlets: parseInt(planForm.maxOutlets, 10),
        maxStaff: parseInt(planForm.maxStaff, 10),
        kdsStationsLimit: parseInt(planForm.kdsStationsLimit, 10),
        inventoryTier: planForm.inventoryTier,
        reportsTier: planForm.reportsTier,
        features: planForm.features.split(',').map((f) => f.trim()).filter(Boolean),
        recommended: planForm.recommended,
      };
      if (editingPlanId) {
        // id is immutable — never sent in PATCH
        await api.updatePlan(editingPlanId, payload);
        setPlansMessage(`Plan '${planForm.name.trim()}' updated. Public pricing page reflects the change immediately.`);
      } else {
        if (planForm.id.trim()) payload.id = planForm.id.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-');
        await api.createPlan(payload);
        setPlansMessage(`Plan '${planForm.name.trim()}' created and published to the pricing page.`);
      }
      setPlanEditorOpen(false); setEditingPlanId(null);
      await refreshPlans();
    } catch (e: any) {
      setPlansMessage(e?.message || 'Plan save failed. Nothing was changed.');
    } finally { setPlanBusy(false); }
  };

  const handleDeletePlan = (plan: any) => {
    setPhraseConfirm({
      title: `Delete plan '${plan.name}'`,
      description: `Removes this plan (${plan.id}) from the public pricing page forever. It cannot be undone while an ACTIVE subscription still uses it.`,
      phrase: `DELETE ${plan.id}`,
      confirmLabel: 'Delete plan',
      run: async () => {
        setPlanBusy(true); setPlansMessage(null);
        try {
          await api.deletePlan(plan.id);
          setPlansMessage(`Plan '${plan.name}' deleted.`);
          if (editingPlanId === plan.id) { setPlanEditorOpen(false); setEditingPlanId(null); }
          await refreshPlans();
        } catch (e: any) {
          setPlansMessage(e?.message || 'Plan deletion failed.');
        } finally { setPlanBusy(false); }
      },
    });
  };

  useEffect(() => {
    void refreshPlatformTenants();
    void refreshPlatformUsers();
    void refreshSignups();
    api.getPlatformHealth().then(setPlatformHealth).catch(() => setPlatformHealth(null));
    void loadPlatformConfig();
    // MRR card: server billing records (prices are minor units — paise).
    setBillingLoading(true);
    api.listPlatformSubscriptions()
      .then((subs) => { setBillingSubs(subs); setBillingError(null); })
      .catch((e: any) => setBillingError(e?.message || 'Could not load subscription billing records.'))
      .finally(() => setBillingLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    if (activeTab === 'TENANTS') { void refreshPlatformTenants(); void refreshPlatformUsers(); }
    if (activeTab === 'SIGNUPS') void refreshSignups();
    if (activeTab === 'PLANS') void refreshPlans();
    if (activeTab === 'ANALYTICS') {
      setAnalyticsLoading(true);
      api.getPlatformAnalytics()
        .then(setPlatformAnalytics)
        .catch(() => setPlatformAnalytics(null))
        .finally(() => setAnalyticsLoading(false));
    }
    if (activeTab === 'PAYMENTS') {
      void refreshManualPayments();
      setSettingsLoading(true);
      api.getManualPaymentSettings().then((settings) => { setManualUpiId(settings.upiId || ''); setManualQrImage(settings.qrImageUrl || ''); })
        .catch((e: any) => setPaymentsError(e?.message || 'Could not load payment settings.'))
        .finally(() => setSettingsLoading(false));
    }
    // Super Admin feature pack: load each tab's data on open (Refresh buttons only
    // re-fetch — without this the panels sat on "Loading…" until manually clicked).
    if (activeTab === 'REVENUE') void api.getRevenue().then(setRevenueData).catch(() => setRevenueData(null));
    if (activeTab === 'HEALTH' || activeTab === 'IMPERSONATE') void api.getTenantHealth().then(setTenantHealthData).catch(() => setTenantHealthData(null));
    if (activeTab === 'FLAGS') void api.getFeatureFlags().then(setFeatureFlags).catch(() => setFeatureFlags([]));
    if (activeTab === 'TICKETS') void api.getSupportTickets().then(setSupportTickets).catch(() => setSupportTickets([]));
    if (activeTab === 'RECON') void api.getBillingRecon().then(setBillingRecon).catch(() => setBillingRecon(null));
    if (activeTab === 'USAGE') void api.getUsageAnalytics().then(setUsageData).catch(() => setUsageData(null));
    if (activeTab === 'BACKUPS') void api.listBackups().then((r: any) => setBackups(r?.backups || r || [])).catch(() => setBackups([]));
    if (activeTab === 'RATELIMITS') void api.getRateLimits().then(setRateLimits).catch(() => setRateLimits(null));
    if (activeTab === 'CHANGELOG') void api.getChangelog().then(setChangelog).catch(() => setChangelog([]));
    if (activeTab === 'DOMAINS') void api.getTenantDomains().then((r: any) => setTenantDomains(r || [])).catch(() => setTenantDomains([]));
  }, [activeTab]);

  // Provisioning queue: real server data on tab open, light 10s refresh while visible.
  useEffect(() => {
    if (activeTab !== 'PROVISIONING') return;
    void refreshQueue();
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') void refreshQueue({ silent: true });
    }, 10_000);
    return () => window.clearInterval(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Audit trail: persisted server events on tab open (session events merge in as fallback).
  useEffect(() => {
    if (activeTab !== 'AUDIT') return;
    void refreshAudit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Health probes: run once when the tab opens, then only on explicit re-run.
  useEffect(() => {
    if (activeTab === 'TESTS' && probesRanAt === null && !probesRunning) void runProbes();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, probesRanAt, probesRunning]);

  const selectManualQr = (file?: File) => {
    setSettingsMessage(null);
    if (!file) return;
    if (!['image/png', 'image/jpeg', 'image/webp'].includes(file.type)) { setSettingsMessage('Use a PNG, JPG, or WebP QR image.'); return; }
    if (file.size > 1024 * 1024) { setSettingsMessage('QR image must be 1 MB or smaller.'); return; }
    const reader = new FileReader();
    reader.onload = () => setManualQrImage(String(reader.result || ''));
    reader.onerror = () => setSettingsMessage('Could not read this image. Please try again.');
    reader.readAsDataURL(file);
  };

  const saveManualSettings = async () => {
    setSettingsSaving(true); setSettingsMessage(null);
    try {
      const saved = await api.saveManualPaymentSettings({ upiId: manualUpiId.trim(), qrImageUrl: manualQrImage });
      setManualUpiId(saved.upiId || ''); setManualQrImage(saved.qrImageUrl || '');
      setSettingsMessage('Payment QR / UPI settings saved. Checkout will now use these settings.');
    } catch (e: any) { setSettingsMessage(e?.message || 'Could not save payment settings.'); }
    finally { setSettingsSaving(false); }
  };

  // Reject-with-reason modal (replaces the window.prompt flow)
  const [rejectOrderId, setRejectOrderId] = useState<string | null>(null);
  const [rejectReason, setRejectReason] = useState('Transaction could not be verified. Please contact support.');

  const decideManualPayment = async (orderId: string, approve: boolean) => {
    if (!approve) { setRejectOrderId(orderId); setRejectReason('Transaction could not be verified. Please contact support.'); setPaymentsError(null); return; }
    setPaymentActionId(orderId);
    setPaymentsError(null);
    try {
      await api.approveManualPayment(orderId, 'Manually checked against bank/UPI transaction.');
      await refreshManualPayments();
    } catch (e: any) { setPaymentsError(e?.message || 'Payment review action failed.'); }
    finally { setPaymentActionId(null); }
  };

  const confirmRejectPayment = async () => {
    if (!rejectOrderId) return;
    setPaymentActionId(rejectOrderId);
    setPaymentsError(null);
    try {
      await api.rejectManualPayment(rejectOrderId, rejectReason.trim() || 'Payment could not be verified.');
      setRejectOrderId(null);
      await refreshManualPayments();
    } catch (e: any) { setPaymentsError(e?.message || 'Payment review action failed.'); }
    finally { setPaymentActionId(null); }
  };

  const handleSaveCmsConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    const payload: Partial<PlatformConfig> = {
      brandName: cmsBrandName,
      tagline: cmsTagline,
      headline: cmsHeadline,
      description: cmsSubtitle,
      heroImageUrl: cmsHeroImage,
      badgeText: cmsBadge,
      announcement: cmsAnnouncement,
      announcementActive: cmsAnnouncementActive,
      ctaText: cmsCtaText,
      promotionalOffer: cmsOffer,
      comparisonMatrixJson: cmsComparisonMatrix,
      supportEmail: cmsSupportEmail,
      supportPhone: cmsSupportPhone,
      supportHours: cmsSupportHours,
      supportOffice: cmsSupportOffice,
      stat1Label: cmsStat1Label,
      stat1Value: cmsStat1Val,
      stat2Label: cmsStat2Label,
      stat2Value: cmsStat2Val,
      stat3Label: cmsStat3Label,
      stat3Value: cmsStat3Val,
    };
    setCmsSaving(true);
    setCmsSaveError(null);
    try {
      // Persisted server-side (data/platform-config.json) — survives reloads.
      const saved = await api.savePlatformConfig(payload);
      updatePlatformConfig(payload); // keep the in-app marketing preview in sync
      applyConfigToForm(saved || payload);
      setCmsSavedToast(true);
      setTimeout(() => setCmsSavedToast(false), 3500);
    } catch (err: any) {
      setCmsSaveError(err?.message || 'Could not save platform website settings. Nothing was persisted.');
    } finally {
      setCmsSaving(false);
    }
  };

  const handleRetryJob = async (jobId: string) => {
    setRetryingJobId(jobId);
    setRetryError(null);
    try {
      // store.tsx calls POST /api/admin/provisioning/jobs/:jobId/retry
      // (real server execution). The queue is re-read afterwards either way, so
      // this tab always shows the job's actual persisted state — never a guess.
      await retryProvisioningJob(jobId);
    } catch (err: any) {
      setRetryError(err?.message || 'Retry request failed.');
    } finally {
      setRetryingJobId(null);
      void refreshQueue();
    }
  };

  // --- Tenant invoices: open the modal, load the tenant's issued invoices ---
  const openInvoiceModal = async (tenant: any) => {
    setInvoiceTenant(tenant);
    setTenantInvoices(null);
    setInvoiceEdit(null);
    setInvoiceError(null);
    setInvoiceSaved(null);
    try {
      setTenantInvoices(await api.listAdminInvoices(tenant.id));
    } catch (err: any) {
      setInvoiceError(err?.message || 'Could not load invoices for this tenant.');
      setTenantInvoices([]);
    }
  };

  const saveInvoiceEdit = async () => {
    if (!invoiceEdit) return;
    setInvoiceSaving(true);
    setInvoiceError(null);
    try {
      const patch: Record<string, unknown> = {
        invoiceNumber: String(invoiceEdit.invoiceNumber || '').trim(),
        date: invoiceEdit.date,
        amountMinor: Math.max(0, Math.round(Number(invoiceEdit.amountRupees) * 100)),
        currency: String(invoiceEdit.currency || 'INR').toUpperCase(),
        status: invoiceEdit.status,
        planName: String(invoiceEdit.planName || '').trim(),
        notes: String(invoiceEdit.notes || '').trim(),
      };
      const saved = await api.updateInvoice(invoiceEdit.id, patch);
      setTenantInvoices((prev) => (prev || []).map((i) => (i.id === saved.id ? saved : i)));
      setInvoiceEdit(null);
      setInvoiceSaved(`Invoice ${saved.invoiceNumber} saved.`);
      window.setTimeout(() => setInvoiceSaved(null), 4000);
    } catch (err: any) {
      setInvoiceError(err?.message || 'Invoice could not be saved.');
    } finally {
      setInvoiceSaving(false);
    }
  };

  // MRR: sum of ACTIVE subscription prices in minor units; annual contracts are
  // normalized to a monthly equivalent (amountMinor is the full billing amount).
  const activeSubscriptions = (billingSubs || []).filter((s: any) => s?.status === 'ACTIVE');
  const mrrMinor = activeSubscriptions.reduce((sum: number, s: any) => {
    const amount = Number(s?.amountMinor) || 0;
    return sum + (s?.billingInterval === 'ANNUAL' ? Math.round(amount / 12) : amount);
  }, 0);

  // Queue source: the server list once loaded; otherwise the in-session list
  // (flagged in the UI) so the tab is honest when the API is unreachable.
  const shownQueueJobs = queueJobs ?? provisioningJobs;
  const queueIsServerBacked = queueJobs !== null;

  // Audit merge: persisted server events first, session-only client events kept
  // (and labelled) as fallback/merge — deduped by event id. Until the server
  // list loads, every visible event is session-only and labelled as such.
  const remoteAuditIds = new Set((auditEventsRemote || []).map((r: any) => r.id));
  const mergedAuditEvents = auditEventsRemote
    ? [
        ...auditEventsRemote.map((ae) => ({ ...ae, sessionOnly: false })),
        ...auditEvents.filter((ae) => !remoteAuditIds.has(ae.id)).map((ae) => ({ ...ae, sessionOnly: true })),
      ].sort((a, b) => Date.parse(b.timestamp) - Date.parse(a.timestamp))
    : auditEvents.map((ae) => ({ ...ae, sessionOnly: true }));

  return (
    <div className="min-h-screen bg-canvas text-neutral-900 flex flex-col md:flex-row">
      {/* Skip link — jump straight to the console content. */}
      <a
        href="#superadmin-main"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-[60] focus:rounded-lg focus:bg-neutral-900 focus:px-4 focus:py-2 focus:text-xs focus:font-semibold focus:text-white"
      >
        Skip to main content
      </a>
      {/* Left rail: vertical feature navigation */}
      <aside className="hidden md:flex w-64 shrink-0 flex-col border-r border-neutral-200 bg-white/70 backdrop-blur sticky top-0 h-screen overflow-y-auto">
        <div className="p-4 border-b border-neutral-200">
          <div className="flex items-center gap-2">
            <div className="w-8 h-8 rounded-lg bg-neutral-900 text-white flex items-center justify-center font-bold shadow-sm">
              <Server className="w-4 h-4 text-emerald-400" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold tracking-tight text-neutral-900 truncate">Platform Super Admin</p>
              <p className="text-[10px] font-mono text-neutral-500 truncate">{import.meta.env.PROD ? 'Production' : 'Development'}</p>
            </div>
          </div>
        </div>
        <nav className="flex-1 p-2 space-y-1 text-xs font-semibold">
          {[
            { id: 'SIGNUPS', label: 'Signups', icon: <UserPlus className="w-4 h-4" />, color: 'emerald' },
            { id: 'ANALYTICS', label: 'Analytics', icon: <TrendingUp className="w-4 h-4" />, color: 'emerald' },
            { id: 'REVENUE', label: 'Revenue', icon: <IndianRupee className="w-4 h-4" />, color: 'emerald' },
            { id: 'HEALTH', label: 'Tenant Health', icon: <Activity className="w-4 h-4" />, color: 'emerald' },
            { id: 'FLAGS', label: 'Feature Flags', icon: <Sparkles className="w-4 h-4" />, color: 'emerald' },
            { id: 'TICKETS', label: 'Support Tickets', icon: <Inbox className="w-4 h-4" />, color: 'emerald' },
            { id: 'RECON', label: 'Billing Recon', icon: <ReceiptText className="w-4 h-4" />, color: 'emerald' },
            { id: 'USAGE', label: 'Usage Analytics', icon: <BarChart3 className="w-4 h-4" />, color: 'emerald' },
            { id: 'BACKUPS', label: 'Backups', icon: <History className="w-4 h-4" />, color: 'emerald' },
            { id: 'RATELIMITS', label: 'Rate Limits', icon: <ShieldAlert className="w-4 h-4" />, color: 'emerald' },
            { id: 'IMPERSONATE', label: 'Impersonate', icon: <Eye className="w-4 h-4" />, color: 'emerald' },
            { id: 'CHANGELOG', label: 'Changelog', icon: <Megaphone className="w-4 h-4" />, color: 'emerald' },
            { id: 'DOMAINS', label: 'Domains', icon: <Globe className="w-4 h-4" />, color: 'emerald' },
            { id: 'PROVISIONING', label: 'Provisioning Queue', icon: <Activity className="w-4 h-4" />, color: 'neutral', badge: shownQueueJobs.length },
            { id: 'PAYMENTS', label: 'Manual QR Payments', icon: <QrCode className="w-4 h-4" />, color: 'amber' },
            { id: 'TENANTS', label: 'Tenant Directory', icon: <Building2 className="w-4 h-4" />, color: 'neutral' },
            { id: 'PLANS', label: 'Plans & Pricing', icon: <IndianRupee className="w-4 h-4" />, color: 'neutral' },
            { id: 'AUDIT', label: 'Audit Trail', icon: <History className="w-4 h-4" />, color: 'neutral' },
            { id: 'CMS', label: 'Website CMS', icon: <Globe className="w-4 h-4" />, color: 'purple' },
            { id: 'INBOX', label: 'Inbox & Reviews', icon: <Inbox className="w-4 h-4" />, color: 'sky' },
            { id: 'TESTS', label: 'Health Probes', icon: <CheckCircle2 className="w-4 h-4" />, color: 'emerald' },
            { id: 'DATA', label: 'Data & Recovery', icon: <ShieldAlert className="w-4 h-4" />, color: 'rose' },
          ].map((t) => {
            const active = activeTab === t.id;
            const palette: Record<string, string> = {
              emerald: active ? 'bg-emerald-800 text-white' : 'text-emerald-800 hover:bg-emerald-50',
              amber: active ? 'bg-amber-700 text-white' : 'text-amber-800 hover:bg-amber-50',
              purple: active ? 'bg-purple-700 text-white' : 'text-purple-700 hover:bg-purple-50',
              sky: active ? 'bg-sky-700 text-white' : 'text-sky-700 hover:bg-sky-50',
              rose: active ? 'bg-rose-800 text-white' : 'text-rose-800 hover:bg-rose-50',
              neutral: active ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100',
            };
            return (
              <button
                key={t.id}
                onClick={() => {
                  setActiveTab(t.id as any);
                  if (t.id === 'INBOX') void refreshInbox();
                  if (t.id === 'DATA') void refreshPlatformTenants();
                  if (t.id === 'PLANS') void refreshPlans();
                  if (t.id === 'TENANTS') { void refreshPlatformTenants(); void refreshPlatformUsers(); }
                  if (t.id === 'SIGNUPS') void refreshSignups();
                  if (t.id === 'TESTS' && probesRanAt === null && !probesRunning) void runProbes();
                }}
                className={`w-full flex items-center gap-2.5 px-3 py-2 rounded-lg transition-colors cursor-pointer ${palette[t.color]}`}
              >
                {t.icon}
                <span className="truncate">{t.label}</span>
                {typeof t.badge === 'number' && t.badge > 0 && (
                  <span className={`ml-auto text-[10px] font-mono font-bold px-1.5 py-0.5 rounded ${active ? 'bg-white/20 text-white' : 'bg-amber-100 text-amber-800'}`}>
                    {t.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>
        <div className="p-3 border-t border-neutral-200 text-[10px] text-neutral-500 font-mono">
          Restricted platform operator session
        </div>
      </aside>

      {/* Mobile tab bar (horizontal) */}
      <div className="md:hidden sticky top-0 z-10 bg-white border-b border-neutral-200 px-2 py-2 overflow-x-auto flex gap-2 text-xs font-semibold">
        {['ANALYTICS','PROVISIONING','PAYMENTS','TENANTS','PLANS','AUDIT','CMS','INBOX','TESTS','DATA'].map((id) => (
          <button
            key={id}
            onClick={() => { setActiveTab(id as any); if (id === 'INBOX') void refreshInbox(); if (id === 'DATA' || id === 'TENANTS') { void refreshPlatformTenants(); void refreshPlatformUsers(); } if (id === 'PLANS') void refreshPlans(); if (id === 'TESTS' && probesRanAt === null && !probesRunning) void runProbes(); }}
            className={`shrink-0 px-3 py-1.5 rounded-lg ${activeTab === id ? 'bg-neutral-900 text-white' : 'text-neutral-600 hover:bg-neutral-100'}`}
          >
            {id === 'CMS' ? 'CMS' : id === 'INBOX' ? 'Inbox' : id.replace(/_/g,' ').toLowerCase().replace(/\b\w/g, (c) => c.toUpperCase())}
          </button>
        ))}
      </div>

      {/* Main content */}
      <main id="superadmin-main" tabIndex={-1} className="flex-1 min-w-0 py-6 px-4 md:px-8 focus:outline-none">
        <div className="max-w-6xl mx-auto space-y-6">
          {/* Compact header */}
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3 pb-3 border-b border-neutral-200">
            <div className="flex items-center gap-3">
              <div className="md:hidden w-9 h-9 rounded-lg bg-neutral-900 text-white flex items-center justify-center font-bold shadow-sm">
                <Server className="w-4 h-4 text-emerald-400" />
              </div>
              <div>
                <h1 className="text-xl font-bold tracking-tight text-neutral-900">Platform Super Admin</h1>
                <p className="text-[11px] text-neutral-500 font-mono">
                  {import.meta.env.PROD ? 'Production build' : 'Development build'} · Global Tenant Registry
                </p>
              </div>
            </div>
            <span className="text-[11px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200 w-fit">
              SYSTEM OPERATOR
            </span>
          </div>

          {/* Metrics (compact) */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-3 bg-white rounded-xl border border-neutral-200 shadow-sm space-y-0.5">
              <span className="text-[11px] text-neutral-500">Active Tenants</span>
              <p className="text-xl font-bold font-mono text-neutral-900">
                {platformTenants.length
                  ? platformTenants.filter((t: any) => (t.status || 'ACTIVE') === 'ACTIVE').length
                  : platformHealth?.tenantsCount ?? '—'}
              </p>
              <p className="text-[10px] text-neutral-500 font-mono">{platformTenants.length ? `of ${platformTenants.length} total` : 'server-reported count'}</p>
            </div>
            <div className="p-3 bg-white rounded-xl border border-neutral-200 shadow-sm space-y-0.5">
              <span className="text-[11px] text-neutral-500">Platform MRR</span>
              <p className="text-xl font-bold font-mono text-neutral-900">
                {billingLoading ? '…' : billingSubs ? formatMinorCurrency(mrrMinor, 'INR') : '—'}
              </p>
              <p className="text-[10px] text-neutral-500 font-mono truncate">
                {billingError ? 'unavailable' : billingLoading ? 'fetching…' : `${activeSubscriptions.length} active · annual÷12`}
              </p>
            </div>
            <div className="p-3 bg-white rounded-xl border border-neutral-200 shadow-sm space-y-0.5">
              <span className="text-[11px] text-neutral-500">Provisioning Queue</span>
              <p className="text-xl font-bold font-mono text-amber-700">{platformHealth ? `${platformHealth.pendingProvisioningJobs} Pending` : 'Unavailable'}</p>
              <p className="text-[10px] text-neutral-500 font-mono">Authenticated metric</p>
            </div>
            <div className="p-3 bg-white rounded-xl border border-neutral-200 shadow-sm space-y-0.5">
              <span className="text-[11px] text-neutral-500">API / Storage</span>
              <p className="text-xl font-bold font-mono text-neutral-700">{platformHealth?.status || 'Unavailable'}</p>
              <p className="text-[10px] text-neutral-500 font-mono truncate">{platformHealth?.storage || 'not connected'}</p>
            </div>
          </div>

          {/* What this section is for — one line so the operator always knows the purpose. */}
          {TAB_HELP[activeTab] && (
            <div className="flex items-start gap-3 rounded-xl border border-emerald-200 bg-emerald-50/70 px-4 py-3">
              <div className="mt-0.5 shrink-0 text-emerald-700">
                <Activity className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <p className="text-[11px] font-bold uppercase tracking-wide text-emerald-900">
                  {TAB_HELP[activeTab].title} — what this does
                </p>
                <p className="text-xs text-emerald-900/90 mt-0.5 leading-relaxed">{TAB_HELP[activeTab].purpose}</p>
              </div>
            </div>
          )}

          {/* Tab content below — keep all existing {activeTab === 'X' && (...)} blocks */}

        {/* Tab: Signups — every signup with date + time, full details, suspend & delete */}
        {activeTab === 'SIGNUPS' && (
          <>
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="p-6 border-b border-neutral-200 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900">Signups Ledger</h3>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Every restaurant that signed up — when they signed up (date &amp; time), who they are, which plan they picked,
                    and how much of the workspace they use. Suspend locks the owners out; delete removes the workspace for good.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <input
                    value={signupSearch}
                    onChange={(e) => setSignupSearch(e.target.value)}
                    placeholder="Search name, slug, owner or email…"
                    className="w-56 rounded-lg border border-neutral-300 px-3 py-2 text-xs outline-none focus:border-emerald-600 focus:ring-2 focus:ring-emerald-600/20"
                  />
                  <button onClick={() => void refreshSignups()} className="rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold hover:bg-neutral-50 cursor-pointer">
                    {signupsLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                </div>
              </div>

              {/* Summary counters */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 p-6 border-b border-neutral-200 bg-neutral-50/50">
                {[
                  { label: 'Total signups', value: signupsData?.signups?.length ?? '—', tone: 'text-neutral-900' },
                  { label: 'Active', value: signupsData?.signups?.filter((s: any) => s.status === 'ACTIVE').length ?? '—', tone: 'text-emerald-700' },
                  { label: 'Suspended', value: signupsData?.signups?.filter((s: any) => s.status === 'SUSPENDED').length ?? '—', tone: 'text-rose-700' },
                  { label: 'Pending accounts', value: signupsData?.pendingAccounts?.length ?? '—', tone: 'text-amber-700' },
                ].map((c) => (
                  <div key={c.label} className="rounded-xl border border-neutral-200 bg-white px-4 py-3">
                    <p className="text-[11px] text-neutral-500">{c.label}</p>
                    <p className={`text-xl font-bold font-mono ${c.tone}`}>{c.value}</p>
                  </div>
                ))}
              </div>

              {/* Filters */}
              <div className="flex flex-wrap items-center gap-2 px-6 pt-4">
                {([
                  { id: 'ALL', label: 'All' },
                  { id: 'ACTIVE', label: 'Active' },
                  { id: 'SUSPENDED', label: 'Suspended' },
                  { id: 'PENDING', label: 'Pending accounts' },
                ] as const).map((f) => (
                  <button
                    key={f.id}
                    onClick={() => setSignupFilter(f.id)}
                    className={`rounded-lg px-3 py-1.5 text-[11px] font-semibold border cursor-pointer ${
                      signupFilter === f.id ? 'bg-neutral-900 text-white border-neutral-900' : 'bg-white text-neutral-600 border-neutral-300 hover:bg-neutral-50'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              {signupMessage && (
                <p role="status" className="mx-6 mt-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-900">
                  {signupMessage}
                </p>
              )}

              {/* Restaurants */}
              {(signupFilter === 'ALL' || signupFilter === 'ACTIVE' || signupFilter === 'SUSPENDED') && (
                <div className="overflow-x-auto text-xs mt-4">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-neutral-50 border-y border-neutral-200 text-neutral-700">
                        <th className="py-3 px-6 font-semibold">Signup date &amp; time</th>
                        <th className="py-3 px-6 font-semibold">Restaurant</th>
                        <th className="py-3 px-6 font-semibold">Owner</th>
                        <th className="py-3 px-6 font-semibold">Plan</th>
                        <th className="py-3 px-6 font-semibold">Usage</th>
                        <th className="py-3 px-6 font-semibold">Status</th>
                        <th className="py-3 px-6 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {(signupsData?.signups || [])
                        .filter((s: any) => (signupFilter === 'ALL' ? true : s.status === signupFilter))
                        .filter((s: any) => {
                          const q = signupSearch.trim().toLowerCase();
                          if (!q) return true;
                          return [s.name, s.slug, s.owner?.fullName, s.owner?.email, s.owner?.phone]
                            .filter(Boolean)
                            .some((v: string) => String(v).toLowerCase().includes(q));
                        })
                        .map((s: any) => (
                          <tr key={s.tenantId} className="hover:bg-neutral-50/60">
                            <td className="py-3.5 px-6 font-mono text-[11px] text-neutral-700">
                              <span className="inline-flex items-center gap-1.5">
                                <CalendarClock className="w-3.5 h-3.5 text-neutral-400" />
                                {formatSignupDateTime(s.signupAt)}
                              </span>
                            </td>
                            <td className="py-3.5 px-6">
                              <p className="font-bold text-neutral-900">{s.name}</p>
                              <p className="font-mono text-[11px] text-emerald-800">/m/{s.slug}</p>
                            </td>
                            <td className="py-3.5 px-6">
                              <p className="font-semibold text-neutral-900">{s.owner?.fullName || '—'}</p>
                              <p className="font-mono text-[11px] text-neutral-500">{s.owner?.email || '—'}</p>
                              <p className="text-[11px] text-neutral-500">{s.owner?.phone || '—'}</p>
                            </td>
                            <td className="py-3.5 px-6">
                              {s.plan ? (
                                <>
                                  <p className="font-semibold">{s.plan.planName}</p>
                                  <p className="text-[11px] text-neutral-500 capitalize">
                                    {s.plan.billingInterval?.toLowerCase()} · {s.plan.status}
                                  </p>
                                </>
                              ) : (
                                <span className="text-amber-700 font-semibold">No plan</span>
                              )}
                            </td>
                            <td className="py-3.5 px-6 text-[11px] text-neutral-600 font-mono">
                              {s.counts.outlets} out · {s.counts.menuItems} dishes · {s.counts.orders} orders · {s.counts.staff} staff
                            </td>
                            <td className="py-3.5 px-6">
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                                s.status === 'ACTIVE' ? 'text-emerald-800 bg-emerald-50' : s.status === 'SUSPENDED' ? 'text-rose-800 bg-rose-50' : 'text-neutral-700 bg-neutral-100'
                              }`}>
                                {s.status}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap space-x-3">
                              <button onClick={() => setSignupDetail(s)} className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer">Details…</button>
                              <button
                                disabled={signupBusyId === s.tenantId}
                                onClick={() => void toggleSignupSuspension(s)}
                                className={`text-xs font-semibold hover:underline cursor-pointer disabled:opacity-50 ${s.status === 'SUSPENDED' ? 'text-emerald-700' : 'text-amber-700'}`}
                              >
                                {s.status === 'SUSPENDED' ? 'Reactivate…' : 'Suspend…'}
                              </button>
                              <button
                                disabled={signupBusyId === s.tenantId}
                                onClick={() => deleteSignupRecord(s)}
                                className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                Delete…
                              </button>
                            </td>
                          </tr>
                        ))}
                        {!(signupsData?.signups || []).length && (
                          <tr>
                            <td colSpan={7} className="p-6 text-center text-neutral-500">
                              {signupsLoading ? 'Loading signups…' : 'No restaurant signups yet. They appear here the moment someone completes registration.'}
                            </td>
                          </tr>
                        )}
                    </tbody>
                  </table>
                </div>
              )}

              {/* Accounts that signed up but never finished onboarding */}
              {(signupFilter === 'ALL' || signupFilter === 'PENDING') && (
                <div className="overflow-x-auto text-xs mt-6 border-t border-neutral-200">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                        <th className="py-3 px-6 font-semibold">Signup date &amp; time</th>
                        <th className="py-3 px-6 font-semibold">Name</th>
                        <th className="py-3 px-6 font-semibold">Email</th>
                        <th className="py-3 px-6 font-semibold">Phone</th>
                        <th className="py-3 px-6 font-semibold">Status</th>
                        <th className="py-3 px-6 font-semibold text-right">Actions</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {(signupsData?.pendingAccounts || [])
                        .filter((a: any) => {
                          const q = signupSearch.trim().toLowerCase();
                          if (!q) return true;
                          return [a.fullName, a.email, a.phone].filter(Boolean).some((v: string) => String(v).toLowerCase().includes(q));
                        })
                        .map((a: any) => (
                          <tr key={a.userId} className="hover:bg-neutral-50/60">
                            <td className="py-3.5 px-6 font-mono text-[11px] text-neutral-700">
                              <span className="inline-flex items-center gap-1.5">
                                <CalendarClock className="w-3.5 h-3.5 text-neutral-400" />
                                {formatSignupDateTime(a.signupAt)}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 font-semibold text-neutral-900">{a.fullName || '—'}</td>
                            <td className="py-3.5 px-6 font-mono text-[11px] text-neutral-600">{a.email}</td>
                            <td className="py-3.5 px-6 text-neutral-600">{a.phone || '—'}</td>
                            <td className="py-3.5 px-6">
                              <span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${a.suspendedAt ? 'text-rose-800 bg-rose-50' : 'text-amber-800 bg-amber-50'}`}>
                                {a.suspendedAt ? 'Suspended' : 'Registered'}
                              </span>
                            </td>
                            <td className="py-3.5 px-6 text-right whitespace-nowrap space-x-3">
                              <button
                                disabled={signupBusyId === a.userId}
                                onClick={() => {
                                  setSignupBusyId(a.userId);
                                  void api.setSignupAccountStatus(a.userId, !a.suspendedAt)
                                    .then(() => { setSignupMessage(`${a.email} ${a.suspendedAt ? 'reactivated' : 'suspended'}.`); return refreshSignups(); })
                                    .catch((e: any) => setSignupMessage(e?.message || 'Could not update this account.'))
                                    .finally(() => setSignupBusyId(null));
                                }}
                                className="text-xs font-semibold text-amber-700 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                {a.suspendedAt ? 'Reactivate…' : 'Suspend…'}
                              </button>
                              <button
                                disabled={signupBusyId === a.userId}
                                onClick={() => deletePendingAccount(a)}
                                className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer disabled:opacity-50"
                              >
                                Delete…
                              </button>
                            </td>
                          </tr>
                        ))}
                        {!(signupsData?.pendingAccounts || []).length && (
                          <tr><td colSpan={6} className="p-6 text-center text-neutral-500">No pending accounts — every registered account has a restaurant workspace.</td></tr>
                        )}
                    </tbody>
                  </table>
                </div>
              )}
            </div>

            {/* Full signup detail */}
            {signupDetail && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setSignupDetail(null)}>
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-label="Signup details"
                  className="bg-white rounded-2xl max-w-3xl w-full max-h-[88vh] overflow-y-auto shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="p-6 border-b border-neutral-200 flex items-start justify-between gap-3 sticky top-0 bg-white">
                    <div>
                      <h3 className="font-bold text-base text-neutral-900">{signupDetail.name}</h3>
                      <p className="text-xs text-neutral-500 font-mono mt-0.5">/m/{signupDetail.slug} · {signupDetail.tenantId}</p>
                    </div>
                    <button onClick={() => setSignupDetail(null)} aria-label="Close details" className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer">×</button>
                  </div>

                  <div className="p-6 space-y-5 text-xs">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                      <div className="rounded-xl border border-neutral-200 p-4 space-y-1">
                        <p className="text-[11px] uppercase tracking-wide text-neutral-500 font-semibold">Signup</p>
                        <p className="font-mono text-neutral-900">{formatSignupDateTime(signupDetail.signupAt)}</p>
                        <p className="text-[11px] text-neutral-500">Workspace created {formatSignupDateTime(signupDetail.createdAt)}</p>
                      </div>
                      <div className="rounded-xl border border-neutral-200 p-4 space-y-1">
                        <p className="text-[11px] uppercase tracking-wide text-neutral-500 font-semibold">Owner</p>
                        <p className="font-semibold text-neutral-900">{signupDetail.owner?.fullName || '—'}</p>
                        <p className="font-mono text-neutral-600">{signupDetail.owner?.email || '—'}</p>
                        <p className="text-neutral-600">{signupDetail.owner?.phone || '—'}</p>
                      </div>
                      <div className="rounded-xl border border-neutral-200 p-4 space-y-1">
                        <p className="text-[11px] uppercase tracking-wide text-neutral-500 font-semibold">Restaurant details</p>
                        <p className="text-neutral-800">{signupDetail.contact?.address || '—'}</p>
                        <p className="text-neutral-600">{signupDetail.contact?.phone || '—'}</p>
                        <p className="text-neutral-600">GSTIN: {signupDetail.contact?.taxGstin || '—'}</p>
                        <p className="text-neutral-600">Custom domain: {signupDetail.contact?.customDomain || '—'}</p>
                      </div>
                      <div className="rounded-xl border border-neutral-200 p-4 space-y-1">
                        <p className="text-[11px] uppercase tracking-wide text-neutral-500 font-semibold">Subscription</p>
                        {signupDetail.plan ? (
                          <>
                            <p className="font-semibold text-neutral-900">{signupDetail.plan.planName}</p>
                            <p className="capitalize text-neutral-600">{signupDetail.plan.billingInterval} · {signupDetail.plan.status}</p>
                            <p className="text-neutral-600">Renews {formatSignupDateTime(signupDetail.plan.currentPeriodEnd)}</p>
                            <p className="text-neutral-600">Paid revenue: {formatMinorCurrency(signupDetail.revenueMinor, signupDetail.plan.currency || 'INR')}</p>
                          </>
                        ) : (
                          <p className="text-amber-700 font-semibold">No plan assigned yet</p>
                        )}
                      </div>
                    </div>

                    <div className="rounded-xl border border-neutral-200 p-4">
                      <p className="text-[11px] uppercase tracking-wide text-neutral-500 font-semibold mb-2">Workspace usage</p>
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-3">
                        {[
                          { label: 'Outlets', value: signupDetail.counts.outlets },
                          { label: 'Tables', value: signupDetail.counts.tables },
                          { label: 'Categories', value: signupDetail.counts.categories },
                          { label: 'Dishes', value: signupDetail.counts.menuItems },
                          { label: 'Orders', value: signupDetail.counts.orders },
                          { label: 'Staff', value: signupDetail.counts.staff },
                        ].map((c) => (
                          <div key={c.label} className="rounded-lg bg-neutral-50 px-3 py-2 text-center">
                            <p className="text-lg font-bold font-mono text-neutral-900">{c.value}</p>
                            <p className="text-[10px] text-neutral-500">{c.label}</p>
                          </div>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-neutral-200 p-4">
                      <p className="text-neutral-600">
                        Status is <span className="font-semibold text-neutral-900">{signupDetail.status}</span>.
                        Suspending blocks the owners from signing in; deleting removes the workspace and all of its data.
                      </p>
                      <div className="flex items-center gap-3">
                        <button
                          disabled={signupBusyId === signupDetail.tenantId}
                          onClick={() => { void toggleSignupSuspension(signupDetail); setSignupDetail(null); }}
                          className="rounded-lg border border-amber-300 px-3 py-2 text-xs font-semibold text-amber-800 hover:bg-amber-50 cursor-pointer disabled:opacity-50"
                        >
                          {signupDetail.status === 'SUSPENDED' ? 'Reactivate' : 'Suspend'}
                        </button>
                        <button
                          disabled={signupBusyId === signupDetail.tenantId}
                          onClick={() => { deleteSignupRecord(signupDetail); setSignupDetail(null); }}
                          className="rounded-lg bg-rose-700 px-3 py-2 text-xs font-semibold text-white hover:bg-rose-800 cursor-pointer disabled:opacity-50"
                        >
                          Delete permanently
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </>
        )}

        {/* Tab: Plans & Pricing — full plan catalog editor for the public pricing page */}
        {activeTab === 'PLANS' && (
          <div className="space-y-5">
            <section className="rounded-2xl border border-neutral-200 bg-white p-6">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <h3 className="font-bold">Plan catalog &amp; pricing</h3>
                  <p className="mt-1 text-xs text-neutral-500">Edit what restaurants see on the pricing page. Changes apply immediately — the pricing page, checkout limits and plan enforcement all read this catalog.</p>
                </div>
                <div className="flex gap-2">
                  <button onClick={() => void refreshPlans()} className="rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold cursor-pointer">Refresh</button>
                  <button onClick={openCreatePlan} className="rounded-lg bg-neutral-900 px-3 py-2 text-xs font-bold text-white cursor-pointer">+ New plan</button>
                </div>
              </div>
              {plansMessage && <p role="status" className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{plansMessage}</p>}
              {plansError && <p className="mt-4 rounded-lg border border-red-200 bg-red-50 p-3 text-sm font-semibold text-red-700">{plansError}</p>}

              {plansLoading ? (
                <p className="py-6 text-sm text-neutral-500">Loading plan catalog…</p>
              ) : (
                <div className="mt-4 divide-y divide-neutral-100">
                  {(platformPlans || []).map((plan) => (
                    <div key={plan.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="font-semibold">{plan.name}</p>
                          <span className="font-mono text-xs text-neutral-500">{plan.id}</span>
                          {plan.recommended && <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">RECOMMENDED</span>}
                          {plan.badge && <span className="text-[10px] font-mono text-neutral-600 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200">{plan.badge}</span>}
                        </div>
                        <p className="mt-1 text-xs text-neutral-600">{plan.description}</p>
                        <p className="mt-1.5 font-mono text-xs text-neutral-500">
                          {formatMinorCurrency(plan.priceMonthlyMinor, plan.currency || 'INR')}/mo · {formatMinorCurrency(plan.priceAnnualMinor, plan.currency || 'INR')}/yr · outlets {plan.maxOutlets} · staff {plan.maxStaff} · KDS {plan.kdsStationsLimit}
                        </p>
                      </div>
                      <div className="shrink-0 flex gap-2">
                        <button onClick={() => openEditPlan(plan)} className="rounded-lg border border-neutral-300 px-3 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-100 cursor-pointer">Edit</button>
                        <button disabled={planBusy} onClick={() => void handleDeletePlan(plan)} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-800 hover:bg-rose-50 disabled:opacity-50 cursor-pointer">Delete</button>
                      </div>
                    </div>
                  ))}
                  {(platformPlans || []).length === 0 && <p className="py-6 text-sm text-neutral-500">No plans in the catalog yet. Create the first plan.</p>}
                </div>
              )}
            </section>

            {planEditorOpen && (
              <section className="rounded-2xl border border-neutral-300 bg-white p-6 space-y-4" data-testid="plan-editor">
                <div className="flex items-center justify-between">
                  <h3 className="font-bold">{editingPlanId ? `Edit plan: ${editingPlanId}` : 'Create new plan'}</h3>
                  <button onClick={() => { setPlanEditorOpen(false); setEditingPlanId(null); }} className="text-xs font-semibold text-neutral-500 hover:text-neutral-900 underline underline-offset-2 cursor-pointer">Cancel</button>
                </div>
                <div className="grid gap-4 sm:grid-cols-2">
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Plan name *
                    <input value={planForm.name} onChange={(e) => setPlanForm({ ...planForm, name: e.target.value })} maxLength={60} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900" placeholder="Growth" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Badge text (optional)
                    <input value={planForm.badge} onChange={(e) => setPlanForm({ ...planForm, badge: e.target.value })} maxLength={40} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900" placeholder="Most Popular" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block sm:col-span-2">
                    Description
                    <textarea value={planForm.description} onChange={(e) => setPlanForm({ ...planForm, description: e.target.value })} rows={2} maxLength={500} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900" placeholder="Complete operational suite with multi-station KDS…" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Monthly price (₹) *
                    <input value={planForm.monthlyRupees} onChange={(e) => setPlanForm({ ...planForm, monthlyRupees: e.target.value })} inputMode="decimal" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" placeholder="1499" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Annual price (₹) *
                    <input value={planForm.annualRupees} onChange={(e) => setPlanForm({ ...planForm, annualRupees: e.target.value })} inputMode="decimal" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" placeholder="14990" />
                  </label>
                  {!editingPlanId && (
                    <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                      Plan id (optional — derived from name)
                      <input value={planForm.id} onChange={(e) => setPlanForm({ ...planForm, id: e.target.value })} maxLength={40} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" placeholder="growth" />
                    </label>
                  )}
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Max outlets
                    <input value={planForm.maxOutlets} onChange={(e) => setPlanForm({ ...planForm, maxOutlets: e.target.value })} inputMode="numeric" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Max staff
                    <input value={planForm.maxStaff} onChange={(e) => setPlanForm({ ...planForm, maxStaff: e.target.value })} inputMode="numeric" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    KDS stations
                    <input value={planForm.kdsStationsLimit} onChange={(e) => setPlanForm({ ...planForm, kdsStationsLimit: e.target.value })} inputMode="numeric" className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900 font-mono" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Inventory tier
                    <select value={planForm.inventoryTier} onChange={(e) => setPlanForm({ ...planForm, inventoryTier: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900">
                      <option value="BASIC">BASIC</option>
                      <option value="ADVANCED">ADVANCED</option>
                      <option value="ENTERPRISE">ENTERPRISE</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                    Reports tier
                    <select value={planForm.reportsTier} onChange={(e) => setPlanForm({ ...planForm, reportsTier: e.target.value })} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900">
                      <option value="DAILY">DAILY</option>
                      <option value="ADVANCED">ADVANCED</option>
                      <option value="CUSTOM_BI">CUSTOM_BI</option>
                    </select>
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 space-y-1 block sm:col-span-2">
                    Features (comma-separated)
                    <textarea value={planForm.features} onChange={(e) => setPlanForm({ ...planForm, features: e.target.value })} rows={3} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900" placeholder="1 Physical Outlet, Fast Touch POS Terminal, Contactless Customer QR Menu" />
                  </label>
                  <label className="text-xs font-semibold text-neutral-600 flex items-center gap-2 sm:col-span-2">
                    <input type="checkbox" checked={planForm.recommended} onChange={(e) => setPlanForm({ ...planForm, recommended: e.target.checked })} className="w-4 h-4" />
                    Mark as recommended plan (the previous recommended plan loses the badge)
                  </label>
                </div>
                <div className="flex items-center gap-3 pt-2 border-t border-neutral-100">
                  <button disabled={planBusy} onClick={() => void handleSavePlan()} className="rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50 cursor-pointer">
                    {planBusy ? 'Saving…' : editingPlanId ? 'Save changes' : 'Create plan'}
                  </button>
                  {editingPlanId && <p className="text-[11px] text-neutral-500">Plan id <code className="font-mono">{editingPlanId}</code> is permanent — checkout links keep their subscription mapping.</p>}
                </div>
              </section>
            )}
          </div>
        )}

        {activeTab === 'DATA' && (
          <div className="space-y-5">
            <section className="rounded-2xl border border-rose-200 bg-rose-50 p-6">
              <h3 className="text-base font-bold text-rose-950">Platform-wide restaurant data wipe</h3>
              <p className="mt-2 text-sm text-rose-900">This is destructive. A timestamped backup is created before deletion. Platform admin accounts, plan catalog and audit history are preserved. Use only for an intentional reset, never as routine maintenance.</p>
              <button disabled={dataBusy} onClick={() => void wipeAllRestaurantData()} className="mt-4 rounded-lg bg-rose-800 px-4 py-2.5 text-sm font-bold text-white disabled:opacity-50">{dataBusy ? 'Working…' : 'Delete all restaurant data'}</button>
            </section>
            <section className="rounded-2xl border border-neutral-200 bg-white p-6">
              <div className="flex items-center justify-between gap-3"><div><h3 className="font-bold">Restaurant workspace deletion</h3><p className="mt-1 text-xs text-neutral-500">Deletes one tenant and its linked operational records after a backup is created.</p></div><button onClick={() => void refreshPlatformTenants()} className="rounded-lg border px-3 py-2 text-xs font-semibold">Refresh</button></div>
              {dataMessage && <p role="status" className="mt-4 rounded-lg border border-neutral-200 bg-neutral-50 p-3 text-sm text-neutral-700">{dataMessage}</p>}
              {dataBusy ? <p className="py-6 text-sm text-neutral-500">Loading / processing…</p> : <div className="mt-4 divide-y divide-neutral-100">{platformTenants.map((tenant) => <div key={tenant.id} className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"><div><p className="font-semibold">{tenant.name}</p><p className="font-mono text-xs text-neutral-500">{tenant.slug} · {tenant.id}</p><p className="mt-1 text-xs text-neutral-500">Status: {tenant.status} · Plan: {tenant.subscription?.planId || 'none'}</p></div><button disabled={dataBusy} onClick={() => void permanentlyDeleteTenant(tenant)} className="rounded-lg border border-rose-200 px-3 py-2 text-xs font-bold text-rose-800 disabled:opacity-50">Permanently delete</button></div>)}{platformTenants.length === 0 && <p className="py-6 text-sm text-neutral-500">No restaurant workspaces found.</p>}</div>}
            </section>
          </div>
        )}

        {/* Tab 0: Platform Analytics */}
        {activeTab === 'ANALYTICS' && (
          <div className="space-y-5">
            {analyticsLoading && (
              <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-10 text-center text-sm text-neutral-500 flex items-center justify-center gap-2">
                <RefreshCw className="w-4 h-4 animate-spin" /> Loading platform analytics…
              </div>
            )}

            {!analyticsLoading && !platformAnalytics && (
              <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-10 text-center text-sm text-neutral-500">
                Analytics could not be loaded. Ensure the platform service is reachable and try again.
              </div>
            )}

            {!analyticsLoading && platformAnalytics && (
              <>
                {/* KPI strip */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                      <Building2 className="w-3.5 h-3.5 text-emerald-700" /> Restaurants
                    </p>
                    <p className="text-2xl font-bold text-neutral-900 font-mono">{platformAnalytics.totals.tenants}</p>
                    <p className="text-[11px] text-neutral-400">{platformAnalytics.totals.activeTenants} active</p>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                      <ReceiptText className="w-3.5 h-3.5 text-emerald-700" /> Active plans
                    </p>
                    <p className="text-2xl font-bold text-neutral-900 font-mono">{platformAnalytics.totals.activeSubscriptions}</p>
                    <p className="text-[11px] text-neutral-400">paid subscriptions</p>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                      <Activity className="w-3.5 h-3.5 text-emerald-700" /> Orders
                    </p>
                    <p className="text-2xl font-bold text-neutral-900 font-mono">{platformAnalytics.totals.orders}</p>
                    <p className="text-[11px] text-neutral-400">{platformAnalytics.totals.paidOrders} paid</p>
                  </div>
                  <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-1">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500 flex items-center gap-1.5">
                      <IndianRupee className="w-3.5 h-3.5 text-emerald-700" /> GMV (paid)
                    </p>
                    <p className="text-2xl font-bold text-emerald-800 font-mono">
                      {formatMinorCurrency(platformAnalytics.totals.revenueMinor, 'INR')}
                    </p>
                    <p className="text-[11px] text-neutral-400">
                      tax collected {formatMinorCurrency(platformAnalytics.totals.taxMinor, 'INR')}
                    </p>
                  </div>
                </div>

                {/* Revenue trend — SVG bars, last 14 days */}
                <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
                  <div>
                    <h3 className="font-bold text-sm text-neutral-900 flex items-center gap-2">
                      <TrendingUp className="w-4 h-4 text-emerald-700" /> Revenue · last 14 days
                    </h3>
                    <p className="text-xs text-neutral-500 mt-0.5">Paid orders across all restaurants.</p>
                  </div>
                  {(() => {
                    const days = platformAnalytics.revenueTrend;
                    const max = Math.max(1, ...days.map((d) => d.revenueMinor));
                    const total = days.reduce((s, d) => s + d.revenueMinor, 0);
                    if (total === 0) {
                      return (
                        <div className="py-8 text-center text-xs text-neutral-400">
                          No paid orders yet — the trend chart fills in as restaurants start selling.
                        </div>
                      );
                    }
                    return (
                      <div className="flex items-end gap-1.5 h-40">
                        {days.map((d) => (
                          <div key={d.date} className="flex-1 flex flex-col items-center gap-1 group">
                            <span className="text-[9px] font-mono text-neutral-400 opacity-0 group-hover:opacity-100 transition-opacity">
                              {d.revenueMinor > 0 ? formatMinorCurrency(d.revenueMinor, 'INR') : ''}
                            </span>
                            <div
                              className="w-full rounded-t bg-emerald-700 group-hover:bg-emerald-800 transition-all min-h-[2px]"
                              style={{ height: `${Math.max(2, (d.revenueMinor / max) * 100)}%` }}
                              title={`${d.date}: ${formatMinorCurrency(d.revenueMinor, 'INR')} · ${d.orders} orders`}
                            />
                            <span className="text-[8px] font-mono text-neutral-400 rotate-0">
                              {d.date.slice(8)}
                            </span>
                          </div>
                        ))}
                      </div>
                    );
                  })()}
                </div>

                <div className="grid lg:grid-cols-2 gap-5">
                  {/* Order status breakdown */}
                  <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
                    <h3 className="font-bold text-sm text-neutral-900">Orders by status</h3>
                    {(() => {
                      const entries = Object.entries(platformAnalytics.statusBreakdown);
                      if (!entries.length) return <p className="text-xs text-neutral-400">No orders yet.</p>;
                      const max = Math.max(...entries.map(([, v]) => v));
                      return (
                        <div className="space-y-2.5">
                          {entries.map(([status, count]) => (
                            <div key={status} className="space-y-1">
                              <div className="flex justify-between text-[11px]">
                                <span className="font-semibold text-neutral-700">{status}</span>
                                <span className="font-mono text-neutral-500">{count}</span>
                              </div>
                              <div className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                                <div className="h-full rounded-full bg-emerald-600" style={{ width: `${(count / max) * 100}%` }} />
                              </div>
                            </div>
                          ))}
                        </div>
                      );
                    })()}
                  </div>

                  {/* Top restaurants */}
                  <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
                    <h3 className="font-bold text-sm text-neutral-900">Top restaurants by revenue</h3>
                    {platformAnalytics.topRestaurants.length === 0 ? (
                      <p className="text-xs text-neutral-400">No paid orders yet.</p>
                    ) : (
                      <div className="space-y-2.5">
                        {platformAnalytics.topRestaurants.map((r, idx) => {
                          const max = platformAnalytics.topRestaurants[0].revenueMinor || 1;
                          return (
                            <div key={r.id} className="space-y-1">
                              <div className="flex justify-between text-[11px] gap-3">
                                <span className="font-semibold text-neutral-800 truncate">
                                  <span className="text-neutral-400 font-mono mr-1.5">#{idx + 1}</span>
                                  {r.name}
                                </span>
                                <span className="font-mono text-emerald-800 shrink-0">{formatMinorCurrency(r.revenueMinor, 'INR')}</span>
                              </div>
                              <div className="h-2 rounded-full bg-neutral-100 overflow-hidden">
                                <div className="h-full rounded-full bg-emerald-700" style={{ width: `${(r.revenueMinor / max) * 100}%` }} />
                              </div>
                              <p className="text-[10px] text-neutral-400 font-mono">/m/{r.slug} · {r.orders} orders</p>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                </div>

                {/* Order type mix */}
                <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
                  <h3 className="font-bold text-sm text-neutral-900">Dining mode mix</h3>
                  {(() => {
                    const entries = Object.entries(platformAnalytics.typeBreakdown);
                    if (!entries.length) return <p className="text-xs text-neutral-400">No orders yet.</p>;
                    const total = entries.reduce((s, [, v]) => s + v, 0);
                    const colors = ['bg-emerald-600', 'bg-amber-500', 'bg-sky-600'];
                    return (
                      <div className="space-y-3">
                        <div className="flex h-4 rounded-full overflow-hidden bg-neutral-100">
                          {entries.map(([, v], i) => (
                            <div key={i} className={`${colors[i % colors.length]} h-full`} style={{ width: `${(v / total) * 100}%` }} />
                          ))}
                        </div>
                        <div className="flex flex-wrap gap-x-5 gap-y-1.5">
                          {entries.map(([type, count], i) => (
                            <span key={type} className="flex items-center gap-1.5 text-[11px] text-neutral-600">
                              <span className={`w-2.5 h-2.5 rounded-sm ${colors[i % colors.length]}`} />
                              {type} · <span className="font-mono">{count}</span>
                            </span>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab: Revenue Dashboard */}
        {activeTab === 'REVENUE' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Revenue Dashboard</h2>
              <button onClick={() => void api.getRevenue().then(setRevenueData).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            {!revenueData ? <div className="bg-white rounded-2xl border p-10 text-center text-sm text-neutral-500">Loading…</div> : (
              <>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
                  <div className="bg-white p-5 rounded-xl border shadow-sm space-y-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">MRR</p><p className="text-2xl font-bold text-neutral-900 font-mono">{formatMinorCurrency(revenueData.mrrMinor, 'INR')}</p></div>
                  <div className="bg-white p-5 rounded-xl border shadow-sm space-y-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">ARR</p><p className="text-2xl font-bold text-neutral-900 font-mono">{formatMinorCurrency(revenueData.arrMinor, 'INR')}</p></div>
                  <div className="bg-white p-5 rounded-xl border shadow-sm space-y-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Total Revenue</p><p className="text-2xl font-bold text-neutral-900 font-mono">{formatMinorCurrency(revenueData.totalRevenueMinor, 'INR')}</p></div>
                  <div className="bg-white p-5 rounded-xl border shadow-sm space-y-1"><p className="text-[11px] font-semibold uppercase tracking-wide text-neutral-500">Churn Rate</p><p className="text-2xl font-bold text-neutral-900 font-mono">{revenueData.churnRate}%</p><p className="text-[10px] text-neutral-400">{revenueData.churnedSubscriptions} churned</p></div>
                </div>
                <div className="bg-white rounded-2xl border shadow-sm p-5">
                  <h3 className="text-sm font-bold text-neutral-900 mb-3">Revenue by Tenant</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Tenant</th><th className="text-left py-2 px-3">Plan</th><th className="text-left py-2 px-3">Status</th><th className="text-right py-2 px-3">Revenue</th><th className="text-right py-2 px-3">Orders</th></tr></thead>
                      <tbody>{(revenueData.revenueByTenant || []).map((t: any) => (
                        <tr key={t.tenantId} className="border-b border-neutral-100"><td className="py-2 px-3 font-medium">{t.name}</td><td className="py-2 px-3">{t.planId || '—'}</td><td className="py-2 px-3">{t.status}</td><td className="py-2 px-3 text-right font-mono">{formatMinorCurrency(t.revenueMinor, 'INR')}</td><td className="py-2 px-3 text-right">{t.orderCount}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                </div>
                {revenueData.overdueInvoices > 0 && <div className="bg-rose-50 border border-rose-200 rounded-xl p-4 text-xs text-rose-800">Overdue: {revenueData.overdueInvoices} invoices ({formatMinorCurrency(revenueData.overdueAmountMinor, 'INR')})</div>}
              </>
            )}
          </div>
        )}

        {/* Tab: Tenant Health */}
        {activeTab === 'HEALTH' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Tenant Health Monitor</h2>
              <button onClick={() => void api.getTenantHealth().then(setTenantHealthData).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            {!tenantHealthData ? <div className="bg-white rounded-2xl border p-10 text-center text-sm text-neutral-500">Loading…</div> : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
                  {Object.entries(tenantHealthData.counts || {}).map(([k, v]) => (
                    <div key={k} className="bg-white p-3 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">{k.replace(/_/g, ' ')}</p><p className="text-xl font-bold font-mono">{String(v)}</p></div>
                  ))}
                </div>
                <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Tenant</th><th className="text-left py-2 px-3">Health</th><th className="text-left py-2 px-3">Plan</th><th className="text-left py-2 px-3">Sub Status</th><th className="text-right py-2 px-3">Orders</th><th className="text-right py-2 px-3">Days to Expiry</th><th className="text-left py-2 px-3">Owner</th></tr></thead>
                    <tbody>{(tenantHealthData.health || []).map((h: any) => (
                      <tr key={h.tenantId} className="border-b border-neutral-100"><td className="py-2 px-3 font-medium">{h.name}</td><td className="py-2 px-3"><span className={`px-2 py-0.5 rounded text-[10px] font-bold ${h.healthStatus === 'HEALTHY' ? 'bg-emerald-50 text-emerald-800' : h.healthStatus === 'AT_RISK' ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'}`}>{h.healthStatus}</span></td><td className="py-2 px-3">{h.planId || '—'}</td><td className="py-2 px-3">{h.subscriptionStatus}</td><td className="py-2 px-3 text-right">{h.orderCount}</td><td className="py-2 px-3 text-right">{h.daysToExpiry ?? '—'}</td><td className="py-2 px-3 text-neutral-500">{h.ownerEmail || '—'}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab: Feature Flags */}
        {activeTab === 'FLAGS' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Feature Flags</h2>
              <button onClick={() => void api.getFeatureFlags().then(setFeatureFlags).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-4">
              <p className="text-xs text-neutral-500">Toggle features globally or per-tenant. Flags stored in feature-flags.json.</p>
              <div className="space-y-2">
                {featureFlags.length === 0 && <p className="text-sm text-neutral-400 text-center py-6">No feature flags configured yet.</p>}
                {featureFlags.map((f: any) => (
                  <div key={f.key + (f.tenantId || 'global')} className="flex items-center justify-between p-3 rounded-lg border border-neutral-200">
                    <div><p className="text-sm font-semibold text-neutral-900">{f.label} <span className="text-[10px] text-neutral-400 font-mono ml-2">{f.key}</span></p><p className="text-[11px] text-neutral-500">{f.description}</p><p className="text-[10px] text-neutral-400">Scope: {f.tenantId || 'Global'}</p></div>
                    <button onClick={() => void api.saveFeatureFlag({ key: f.key, label: f.label, description: f.description, enabled: !f.enabled, tenantId: f.tenantId }).then(() => api.getFeatureFlags().then(setFeatureFlags))} className={`px-3 py-1.5 rounded-lg text-xs font-semibold ${f.enabled ? 'bg-emerald-100 text-emerald-800' : 'bg-neutral-100 text-neutral-600'}`}>{f.enabled ? 'Enabled' : 'Disabled'}</button>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab: Support Tickets */}
        {activeTab === 'TICKETS' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Support Tickets</h2>
              <button onClick={() => void api.getSupportTickets().then(setSupportTickets).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-4">
              {supportTickets.length === 0 && <p className="text-sm text-neutral-400 text-center py-6">No support tickets yet.</p>}
              {supportTickets.map((t: any) => (
                <div key={t.id} className="p-4 rounded-xl border border-neutral-200 space-y-2">
                  <div className="flex items-center justify-between">
                    <div><p className="text-sm font-bold text-neutral-900">{t.subject}</p><p className="text-[11px] text-neutral-500">{t.tenantName} · {t.priority} · {new Date(t.createdAt).toLocaleDateString()}</p></div>
                    <span className={`px-2 py-0.5 rounded text-[10px] font-bold ${t.status === 'OPEN' ? 'bg-amber-50 text-amber-800' : t.status === 'RESOLVED' ? 'bg-emerald-50 text-emerald-800' : 'bg-neutral-100 text-neutral-600'}`}>{t.status}</span>
                  </div>
                  <p className="text-xs text-neutral-700">{t.message}</p>
                  {t.replies?.length > 0 && <div className="pl-3 border-l-2 border-neutral-200 space-y-1">{t.replies.map((r: any, i: number) => <p key={i} className="text-[11px] text-neutral-600"><strong>{r.author}:</strong> {r.message}</p>)}</div>}
                  <div className="flex gap-2">
                    <button onClick={() => void api.updateSupportTicket(t.id, { status: 'IN_PROGRESS' }).then(() => api.getSupportTickets().then(setSupportTickets))} className="text-[10px] font-semibold text-blue-700 hover:underline">In Progress</button>
                    <button onClick={() => void api.updateSupportTicket(t.id, { status: 'RESOLVED' }).then(() => api.getSupportTickets().then(setSupportTickets))} className="text-[10px] font-semibold text-emerald-700 hover:underline">Resolve</button>
                    <button onClick={() => void api.updateSupportTicket(t.id, { status: 'CLOSED' }).then(() => api.getSupportTickets().then(setSupportTickets))} className="text-[10px] font-semibold text-neutral-500 hover:underline">Close</button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Tab: Billing Reconciliation */}
        {activeTab === 'RECON' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Billing Reconciliation</h2>
              <button onClick={() => void api.getBillingRecon().then(setBillingRecon).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            {!billingRecon ? <div className="bg-white rounded-2xl border p-10 text-center text-sm text-neutral-500">Loading…</div> : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Total Invoices</p><p className="text-xl font-bold font-mono">{billingRecon.summary.total}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Paid</p><p className="text-xl font-bold font-mono text-emerald-700">{billingRecon.summary.paid}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Pending</p><p className="text-xl font-bold font-mono text-amber-700">{billingRecon.summary.pending}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Overdue</p><p className="text-xl font-bold font-mono text-rose-700">{billingRecon.summary.overdue}</p></div>
                </div>
                <div className="bg-white rounded-2xl border shadow-sm p-4">
                  <div className="flex justify-between text-xs mb-3"><span className="font-semibold text-neutral-900">Paid: {formatMinorCurrency(billingRecon.summary.paidAmountMinor, 'INR')}</span><span className="font-semibold text-neutral-900">Total: {formatMinorCurrency(billingRecon.summary.totalAmountMinor, 'INR')}</span></div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-xs">
                      <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Invoice</th><th className="text-left py-2 px-3">Tenant</th><th className="text-left py-2 px-3">Plan</th><th className="text-right py-2 px-3">Amount</th><th className="text-left py-2 px-3">Status</th><th className="text-right py-2 px-3">Days</th></tr></thead>
                      <tbody>{(billingRecon.reconciled || []).slice(0, 50).map((r: any) => (
                        <tr key={r.invoiceId} className="border-b border-neutral-100"><td className="py-2 px-3 font-mono">{r.invoiceNumber}</td><td className="py-2 px-3">{r.tenantName}</td><td className="py-2 px-3">{r.planName}</td><td className="py-2 px-3 text-right font-mono">{formatMinorCurrency(r.amountMinor, 'INR')}</td><td className="py-2 px-3"><span className={`px-2 py-0.5 rounded text-[10px] font-bold ${r.status === 'PAID' ? 'bg-emerald-50 text-emerald-800' : r.overdue ? 'bg-rose-50 text-rose-800' : 'bg-amber-50 text-amber-800'}`}>{r.status}{r.overdue ? ' (overdue)' : ''}</span></td><td className="py-2 px-3 text-right">{r.daysSinceInvoice}</td></tr>
                      ))}</tbody>
                    </table>
                  </div>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab: Usage Analytics */}
        {activeTab === 'USAGE' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Usage Analytics</h2>
              <button onClick={() => void api.getUsageAnalytics().then(setUsageData).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            {!usageData ? <div className="bg-white rounded-2xl border p-10 text-center text-sm text-neutral-500">Loading…</div> : (
              <>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Tenants</p><p className="text-xl font-bold font-mono">{usageData.totals.tenants}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Orders</p><p className="text-xl font-bold font-mono">{usageData.totals.orders}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Menu Items</p><p className="text-xl font-bold font-mono">{usageData.totals.menuItems}</p></div>
                  <div className="bg-white p-4 rounded-xl border shadow-sm text-center"><p className="text-[10px] font-semibold uppercase text-neutral-500">Tables</p><p className="text-xl font-bold font-mono">{usageData.totals.tables}</p></div>
                </div>
                <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Tenant</th><th className="text-right py-2 px-3">Orders</th><th className="text-right py-2 px-3">Menu Items</th><th className="text-right py-2 px-3">Categories</th><th className="text-right py-2 px-3">Tables</th><th className="text-left py-2 px-3">Peak Hour</th><th className="text-right py-2 px-3">Revenue</th><th className="text-right py-2 px-3">Avg Order</th></tr></thead>
                    <tbody>{(usageData.usage || []).map((u: any) => (
                      <tr key={u.tenantId} className="border-b border-neutral-100"><td className="py-2 px-3 font-medium">{u.name}</td><td className="py-2 px-3 text-right">{u.orderCount}</td><td className="py-2 px-3 text-right">{u.menuItemCount}</td><td className="py-2 px-3 text-right">{u.categoryCount}</td><td className="py-2 px-3 text-right">{u.tableCount}</td><td className="py-2 px-3">{u.peakHour}</td><td className="py-2 px-3 text-right font-mono">{formatMinorCurrency(u.totalRevenueMinor, 'INR')}</td><td className="py-2 px-3 text-right font-mono">{formatMinorCurrency(u.avgOrderValueMinor, 'INR')}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab: Backups */}
        {activeTab === 'BACKUPS' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Backups</h2>
              <button onClick={() => void api.createBackup().then(() => api.listBackups().then((r: any) => setBackups(r?.backups || r || []))).catch(() => {})} className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg">Create Backup</button>
            </div>
            <div className="bg-white rounded-2xl border shadow-sm p-5">
              <button onClick={() => void api.listBackups().then((r: any) => setBackups(r?.backups || r || [])).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline mb-3">Refresh list</button>
              {backups.length === 0 ? <p className="text-sm text-neutral-400 text-center py-6">No backups found. Click "Create Backup" to make one.</p> : (
                <div className="overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">File</th><th className="text-right py-2 px-3">Size</th><th className="text-left py-2 px-3">Created</th></tr></thead>
                    <tbody>{backups.map((b: any) => (
                      <tr key={b.name} className="border-b border-neutral-100"><td className="py-2 px-3 font-mono text-[11px]">{b.name}</td><td className="py-2 px-3 text-right">{Math.round(b.size / 1024)} KB</td><td className="py-2 px-3">{new Date(b.createdAt).toLocaleString()}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Tab: Rate Limits */}
        {activeTab === 'RATELIMITS' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Rate Limits & Abuse Monitoring</h2>
              <button onClick={() => void api.getRateLimits().then(setRateLimits).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            {!rateLimits ? <div className="bg-white rounded-2xl border p-10 text-center text-sm text-neutral-500">Loading…</div> : (
              <>
                <p className="text-xs text-neutral-500">{rateLimits.note}</p>
                <p className="text-xs text-neutral-600">Total audit events: <strong>{rateLimits.totalAuditEvents}</strong></p>
                <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
                  <table className="w-full text-xs">
                    <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Tenant</th><th className="text-right py-2 px-3">Audit Events</th></tr></thead>
                    <tbody>{(rateLimits.tenants || []).map((t: any) => (
                      <tr key={t.tenantId} className="border-b border-neutral-100"><td className="py-2 px-3 font-medium">{t.name} <span className="text-neutral-400">({t.slug})</span></td><td className="py-2 px-3 text-right">{t.auditEventCount}</td></tr>
                    ))}</tbody>
                  </table>
                </div>
              </>
            )}
          </div>
        )}

        {/* Tab: Impersonate */}
        {activeTab === 'IMPERSONATE' && (
          <div className="space-y-5">
            <h2 className="text-lg font-bold text-neutral-900">Impersonate Tenant (Support)</h2>
            <p className="text-xs text-neutral-500">Log in as a tenant's owner for support purposes. All impersonation is audit-logged.</p>
            <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-3">
              <select id="impersonate-tenant" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm">
                <option value="">Select a tenant…</option>
                {(tenantHealthData?.health || []).map((t: any) => <option key={t.tenantId} value={t.tenantId}>{t.name} ({t.slug})</option>)}
              </select>
              <button onClick={() => { const sel = (document.getElementById('impersonate-tenant') as HTMLSelectElement)?.value; if (sel) void api.impersonateTenant(sel).then((r: any) => alert(`Impersonating ${r.data?.impersonatedEmail} for tenant ${r.data?.tenantName}. Use owner credentials to access the workspace.`)).catch((e: any) => alert(e?.message || 'Failed')); }} className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg">Impersonate Owner</button>
              <p className="text-[10px] text-neutral-400">Note: This returns the owner's identity info. Use it to debug tenant issues. All actions are logged in the audit trail.</p>
            </div>
          </div>
        )}

        {/* Tab: Changelog */}
        {activeTab === 'CHANGELOG' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Changelog / Release Notes</h2>
              <button onClick={() => void api.getChangelog().then(setChangelog).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            <div className="bg-white rounded-2xl border shadow-sm p-5 space-y-4">
              <div className="space-y-2">
                <input id="cl-version" placeholder="Version (e.g. v2.1.0)" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
                <input id="cl-title" placeholder="Title" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" />
                <textarea id="cl-body" placeholder="Release notes body" className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm" rows={4} />
                <button onClick={() => {
                  const v = (document.getElementById('cl-version') as HTMLInputElement)?.value;
                  const t = (document.getElementById('cl-title') as HTMLInputElement)?.value;
                  const b = (document.getElementById('cl-body') as HTMLTextAreaElement)?.value;
                  if (!v || !t || !b) { alert('All fields required'); return; }
                  void api.createChangelog({ version: v, title: t, body: b }).then(() => { (document.getElementById('cl-version') as HTMLInputElement).value = ''; (document.getElementById('cl-title') as HTMLInputElement).value = ''; (document.getElementById('cl-body') as HTMLTextAreaElement).value = ''; api.getChangelog().then(setChangelog); }).catch((e: any) => alert(e?.message || 'Failed'));
                }} className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg">Publish</button>
              </div>
              <div className="space-y-3">
                {changelog.length === 0 && <p className="text-sm text-neutral-400 text-center py-6">No changelog entries yet.</p>}
                {changelog.map((c: any) => (
                  <div key={c.id} className="p-4 rounded-xl border border-neutral-200 space-y-1">
                    <div className="flex items-center justify-between">
                      <p className="text-sm font-bold text-neutral-900">{c.version} — {c.title}</p>
                      <button onClick={() => void api.deleteChangelog(c.id).then(() => api.getChangelog().then(setChangelog))} className="text-[10px] text-rose-600 hover:underline">Delete</button>
                    </div>
                    <p className="text-xs text-neutral-600 whitespace-pre-line">{c.body}</p>
                    <p className="text-[10px] text-neutral-400">{new Date(c.publishedAt).toLocaleString()} by {c.author}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {/* Tab: Domains / White-label */}
        {activeTab === 'DOMAINS' && (
          <div className="space-y-5">
            <div className="flex items-center justify-between">
              <h2 className="text-lg font-bold text-neutral-900">Custom Domains & White-label</h2>
              <button onClick={() => void api.getTenantDomains().then(setTenantDomains).catch(() => {})} className="text-xs font-semibold text-emerald-800 hover:underline">Refresh</button>
            </div>
            <div className="bg-white rounded-2xl border shadow-sm overflow-x-auto">
              <table className="w-full text-xs">
                <thead><tr className="border-b text-neutral-500"><th className="text-left py-2 px-3">Tenant</th><th className="text-left py-2 px-3">Slug</th><th className="text-left py-2 px-3">Custom Domain</th><th className="text-center py-2 px-3">White-label</th><th className="text-right py-2 px-3">Action</th></tr></thead>
                <tbody>{tenantDomains.map((d: any) => (
                  <tr key={d.tenantId} className="border-b border-neutral-100">
                    <td className="py-2 px-3 font-medium">{d.name}</td>
                    <td className="py-2 px-3 text-neutral-500">{d.slug}</td>
                    <td className="py-2 px-3">{d.customDomain || '—'}</td>
                    <td className="py-2 px-3 text-center">{d.whiteLabel ? '✓' : '—'}</td>
                    <td className="py-2 px-3 text-right">
                      <button onClick={() => {
                        setDomainEditorError(null);
                        setDomainEditor({
                          tenantId: d.tenantId,
                          name: d.name,
                          slug: d.slug,
                          customDomain: d.customDomain || '',
                          whiteLabel: !!d.whiteLabel,
                        });
                      }} className="text-[10px] font-semibold text-emerald-700 hover:underline cursor-pointer">Edit</button>
                    </td>
                  </tr>
                ))}</tbody>
              </table>
            </div>
          </div>
        )}


        {/* Custom domain editor — in-app dialog (no native prompt/confirm) */}
        {domainEditor && (
          <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setDomainEditor(null)}>
            <div
              role="dialog"
              aria-modal="true"
              aria-labelledby="domain-editor-title"
              className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 id="domain-editor-title" className="text-base font-bold text-neutral-900">
                    Custom domain &amp; white-label
                  </h3>
                  <p className="text-xs text-neutral-600 mt-1">
                    {domainEditor.name} · <span className="font-mono">/m/{domainEditor.slug}</span>
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setDomainEditor(null)}
                  aria-label="Close dialog"
                  className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer"
                >×</button>
              </div>

              <div>
                <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="tenant-custom-domain">
                  Custom domain
                </label>
                <input
                  id="tenant-custom-domain"
                  type="text"
                  value={domainEditor.customDomain}
                  onChange={(e) => setDomainEditor({ ...domainEditor, customDomain: e.target.value })}
                  placeholder="menu.yourrestaurant.com"
                  className="w-full px-3 py-2 text-sm font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                />
                <p className="text-[10px] text-neutral-500 mt-1">
                  Point this domain at the restaurant&apos;s QR menu. Leave blank to remove it.
                  DNS must point to the platform and an SSL certificate must be issued for it.
                </p>
              </div>

              <label className="flex items-start gap-2 text-xs text-neutral-700">
                <input
                  type="checkbox"
                  checked={domainEditor.whiteLabel}
                  onChange={(e) => setDomainEditor({ ...domainEditor, whiteLabel: e.target.checked })}
                  className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700"
                />
                <span>
                  <span className="font-semibold">Enable white-label</span>
                  <span className="block text-[10px] text-neutral-500">Hides RestaurantOS branding on the guest menu for this restaurant.</span>
                </span>
              </label>

              {domainEditorError && <p role="alert" className="text-xs text-rose-600">{domainEditorError}</p>}

              <div className="flex gap-2 justify-end">
                <button
                  type="button"
                  onClick={() => setDomainEditor(null)}
                  className="px-4 py-2 min-h-9 rounded-lg border border-neutral-300 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={domainEditorBusy}
                  onClick={() => {
                    setDomainEditorBusy(true);
                    setDomainEditorError(null);
                    const domain = domainEditor.customDomain.trim().replace(/^https?:\/\//, '').replace(/\/$/, '');
                    void api.updateTenantDomain(domainEditor.tenantId, {
                      customDomain: domain || null,
                      whiteLabel: domainEditor.whiteLabel,
                    })
                      .then(() => api.getTenantDomains().then(setTenantDomains))
                      .then(() => setDomainEditor(null))
                      .catch((e: any) => setDomainEditorError(e?.message || 'Could not save the domain.'))
                      .finally(() => setDomainEditorBusy(false));
                  }}
                  className="px-4 py-2 min-h-9 rounded-lg text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                >
                  {domainEditorBusy ? 'Saving…' : 'Save changes'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 1: Provisioning Queue & Retries */}
        {activeTab === 'PROVISIONING' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-neutral-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-neutral-900">Asynchronous Provisioning Queue</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Live server queue (GET /admin/provisioning/jobs)
                  {queueFetchedAt ? ` · refreshed ${new Date(queueFetchedAt).toLocaleTimeString()}` : ''}
                  {queueJobs === null && !queueError ? ' · loading…' : ''}. Decoupled from payment capture: retries re-run provisioning without recharging the customer.
                </p>
              </div>
              <button
                onClick={() => void refreshQueue()}
                disabled={queueLoading}
                className="px-3 py-2 rounded-lg border border-neutral-200 text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`inline w-3.5 h-3.5 mr-1 ${queueLoading ? 'animate-spin' : ''}`} />Refresh
              </button>
            </div>

            {queueError && (
              <div className="m-5 p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs">
                {queueError}
                {!queueIsServerBacked && ' Showing in-session jobs only — their state has not been confirmed by the server.'}
              </div>
            )}
            {retryError && (
              <div className="mx-5 mt-5 p-3 rounded-lg border border-rose-200 bg-rose-50 text-rose-800 text-xs">
                Retry request failed: {retryError}
              </div>
            )}

            <div className="divide-y divide-neutral-100 text-xs">
              {shownQueueJobs.map((job) => {
                const statusMeta = getStatusTextMeta(job.status);
                const isFailed = job.status === 'RETRYABLE_FAILURE' || job.status === 'PERMANENT_FAILURE';

                return (
                  <div key={job.id} className="p-5 space-y-3 hover:bg-neutral-50/50 transition-colors">
                    <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
                      <div className="space-y-1">
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-neutral-900">{job.id}</span>
                          <span className="text-neutral-400 font-mono">·</span>
                          <span className="font-bold text-neutral-900">{job.restaurantName}</span>
                          <span className="text-neutral-500 font-mono">(/m/{job.restaurantSlug})</span>
                        </div>
                        <p className="text-neutral-600">{job.currentStep}</p>
                      </div>

                      <div className="flex items-center gap-4">
                        <span className="font-mono text-[11px] text-neutral-500">
                          Attempts: {job.attempts} / {job.maxAttempts}
                        </span>

                        <div className="flex items-center gap-1.5 px-2.5 py-1 rounded bg-neutral-100 font-semibold font-mono text-[11px]">
                          <span className={`w-2 h-2 rounded-full ${statusMeta.dotColor}`} />
                          <span className={statusMeta.textColor}>{job.status}</span>
                        </div>

                        {isFailed && (
                          <button
                            disabled={retryingJobId === job.id}
                            onClick={() => handleRetryJob(job.id)}
                            className="px-3.5 py-1.5 rounded-lg bg-emerald-800 hover:bg-emerald-900 text-white font-semibold text-xs flex items-center gap-1.5 transition-colors cursor-pointer disabled:opacity-50"
                          >
                            <RefreshCw className={`w-3.5 h-3.5 ${retryingJobId === job.id ? 'animate-spin' : ''}`} />
                            <span>{retryingJobId === job.id ? 'Retrying...' : 'Safe Retry'}</span>
                          </button>
                        )}
                      </div>
                    </div>

                    {job.lastError && (
                      <div className="p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 font-mono text-[11px]">
                        ERROR: {job.lastError}
                      </div>
                    )}
                  </div>
                );
              })}
              {shownQueueJobs.length === 0 && (
                <div className="p-8 text-center text-sm text-neutral-500">
                  {queueLoading
                    ? 'Loading the provisioning queue…'
                    : queueIsServerBacked
                      ? 'No provisioning jobs recorded on the server.'
                      : 'No jobs to show.'}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Manual QR/UPI subscription payment review */}
        {activeTab === 'PAYMENTS' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-neutral-200 flex items-center justify-between gap-3">
              <div><h3 className="font-bold text-sm text-neutral-900">Manual QR / UPI Payment Verification</h3><p className="text-xs text-neutral-500 mt-1">Only Super Admin can configure the platform payment details and verify subscription payments.</p></div>
              <button onClick={() => { void refreshManualPayments(); api.getManualPaymentSettings().then((s) => { setManualUpiId(s.upiId || ''); setManualQrImage(s.qrImageUrl || ''); }).catch((e: any) => setPaymentsError(e?.message || 'Could not reload settings.')); }} disabled={paymentsLoading || settingsLoading} className="px-3 py-2 rounded-lg border border-neutral-200 text-xs font-semibold disabled:opacity-50"><RefreshCw className={`inline w-3.5 h-3.5 mr-1 ${paymentsLoading || settingsLoading ? 'animate-spin' : ''}`}/>Refresh</button>
            </div>
            <div className="m-5 p-5 rounded-xl border border-amber-200 bg-amber-50/50 space-y-4">
              <div><h4 className="font-bold text-sm text-neutral-900">Platform payment details</h4><p className="text-xs text-neutral-600 mt-1">Set the UPI ID and upload your own QR. These details will appear in the restaurant owner's subscription checkout. This does not change the restaurant's separate POS “Payment at Counter” flow.</p></div>
              <label className="block space-y-1"><span className="text-xs font-semibold text-neutral-700">Your UPI ID</span><input value={manualUpiId} onChange={(e) => setManualUpiId(e.target.value)} placeholder="yourname@bank" autoComplete="off" className="w-full max-w-lg px-3 py-2.5 border border-neutral-300 rounded-lg bg-white text-sm outline-none focus:ring-2 focus:ring-amber-300" /></label>
              <div className="grid md:grid-cols-[minmax(0,1fr)_180px] gap-4 items-start">
                <label className="block space-y-2"><span className="text-xs font-semibold text-neutral-700">Upload payment QR image (PNG / JPG / WebP, max 1 MB)</span><input type="file" accept="image/png,image/jpeg,image/webp" onChange={(e) => selectManualQr(e.target.files?.[0])} className="block w-full text-xs text-neutral-700 file:mr-3 file:px-3 file:py-2 file:rounded-lg file:border-0 file:bg-neutral-900 file:text-white" /><p className="text-[11px] text-neutral-500">Image is saved in the server's private data directory and delivered to checkout through the settings API.</p>{manualQrImage && <button type="button" onClick={() => setManualQrImage('')} className="text-xs font-semibold text-rose-700 underline">Remove current QR</button>}</label>
                <div className="min-h-[150px] rounded-xl border border-neutral-200 bg-white p-3 flex items-center justify-center">{manualQrImage ? <img src={manualQrImage} alt="Configured platform payment QR preview" className="max-h-40 max-w-full object-contain" /> : <div className="text-center text-xs text-neutral-400"><QrCode className="w-8 h-8 mx-auto mb-2"/>No QR uploaded</div>}</div>
              </div>
              <div className="flex flex-wrap items-center gap-3"><button onClick={() => void saveManualSettings()} disabled={settingsSaving || settingsLoading} className="px-4 py-2.5 rounded-lg bg-neutral-900 text-white text-xs font-bold disabled:opacity-50">{settingsSaving ? 'Saving…' : 'Save payment details'}</button>{settingsMessage && <p role="status" className="text-xs text-neutral-700">{settingsMessage}</p>}</div>
            </div>
            <div className="px-6 py-4 border-y border-neutral-100 flex items-center justify-between gap-3"><div><h4 className="font-bold text-sm text-neutral-900">Payment requests</h4><p className="text-xs text-neutral-500 mt-1">Verify the actual bank/UPI transaction before approving. A submitted UTR alone is not proof of payment.</p></div><span className="text-xs font-semibold text-neutral-500">{manualPayments.filter((p) => p.status === 'PENDING_REVIEW').length} pending</span></div>
            {paymentsError && <div className="m-5 p-3 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs">{paymentsError}</div>}
            {paymentsLoading ? <div className="p-8 text-sm text-neutral-500">Loading payment requests…</div> : manualPayments.length === 0 ? <div className="p-8 text-sm text-neutral-500">No manual QR payment requests yet.</div> : <div className="divide-y divide-neutral-100">
              {manualPayments.map((payment) => {
                const pending = payment.status === 'PENDING_REVIEW';
                return <div key={payment.id} className="p-5 space-y-3">
                  <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
                    <div className="space-y-1 text-xs">
                      <div className="flex flex-wrap items-center gap-2"><strong className="text-sm text-neutral-900">{payment.restaurantName}</strong><span className={`px-2 py-1 rounded font-bold ${pending ? 'bg-amber-100 text-amber-800' : payment.status === 'PAID' ? 'bg-emerald-100 text-emerald-800' : 'bg-neutral-100 text-neutral-700'}`}>{payment.status}</span></div>
                      <p className="text-neutral-500">Owner user ID: <code>{payment.userId}</code></p>
                      <p>Order: <code className="font-mono">{payment.id}</code> · Plan: <strong>{payment.planId}</strong> · {payment.billingInterval}</p>
                      <p className="text-sm font-bold">Amount: {formatMinorCurrency(payment.totalAmountMinor, payment.currency)}</p>
                      <p>UTR / transaction reference: <code className="font-mono font-bold text-neutral-900">{payment.paymentReference || 'Not submitted'}</code></p>
                      <p className="text-neutral-500">Submitted: {payment.paymentSubmittedAt ? new Date(payment.paymentSubmittedAt).toLocaleString() : 'Not submitted'}</p>
                      {pending && <LiveClock expiresAt={payment.reviewExpiresAt} />}
                      {payment.reviewNote && <p className="text-neutral-600">Review note: {payment.reviewNote}</p>}
                    </div>
                    {pending && <div className="flex items-center gap-2 shrink-0"><button disabled={paymentActionId === payment.id} onClick={() => void decideManualPayment(payment.id, true)} className="px-4 py-2 rounded-lg bg-emerald-800 text-white text-xs font-semibold disabled:opacity-50"><CheckCircle2 className="inline w-3.5 h-3.5 mr-1"/>Approve & provision</button><button disabled={paymentActionId === payment.id} onClick={() => void decideManualPayment(payment.id, false)} className="px-4 py-2 rounded-lg bg-rose-50 border border-rose-200 text-rose-800 text-xs font-semibold disabled:opacity-50">Reject</button></div>}
                  </div>
                </div>;
              })}
            </div>}
          </div>
        )}

        {/* Reject payment modal — typed reason with a proper form */}
        {rejectOrderId && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setRejectOrderId(null)}>
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900">Reject payment request</h3>
                  <p className="text-xs text-neutral-500 mt-0.5">Order <code className="font-mono">{rejectOrderId.slice(0, 18)}</code> — the customer sees your reason on the checkout screen.</p>
                </div>
                <button onClick={() => setRejectOrderId(null)} className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer">×</button>
              </div>
              <label className="text-xs font-semibold text-neutral-600 space-y-1 block">
                Reason shown to the customer
                <textarea value={rejectReason} onChange={(e) => setRejectReason(e.target.value)} rows={3} maxLength={500} className="mt-1 w-full rounded-lg border border-neutral-300 px-3 py-2 text-sm font-normal text-neutral-900" />
              </label>
              <div className="flex items-center justify-end gap-2 pt-2 border-t border-neutral-100">
                <button onClick={() => setRejectOrderId(null)} className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer">Cancel</button>
                <button disabled={paymentActionId === rejectOrderId} onClick={() => void confirmRejectPayment()} className="rounded-lg bg-rose-800 px-4 py-2 text-xs font-bold text-white hover:bg-rose-900 disabled:opacity-50 cursor-pointer">
                  {paymentActionId === rejectOrderId ? 'Rejecting…' : 'Reject payment'}
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tab 2: Tenant Directory */}
        {activeTab === 'TENANTS' && (<>
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-neutral-200">
              <h3 className="font-bold text-sm text-neutral-900">Tenant Directory</h3>
              <p className="text-xs text-neutral-500 mt-0.5">Isolated customer restaurant organizations.</p>
            </div>

            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                    <th className="py-3 px-6 font-semibold">Tenant Name</th>
                    <th className="py-3 px-6 font-semibold">Slug (Public QR)</th>
                    <th className="py-3 px-6 font-semibold">Plan</th>
                    <th className="py-3 px-6 font-semibold">Status</th>
                    <th className="py-3 px-6 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {platformTenants.map((tenant) => (
                    <tr key={tenant.id} className="hover:bg-neutral-50/60">
                      <td className="py-3.5 px-6 font-bold text-neutral-900">{tenant.name}</td>
                      <td className="py-3.5 px-6 font-mono text-emerald-800">/m/{tenant.slug}</td>
                      <td className="py-3.5 px-6 capitalize">{tenant.subscription ? `${tenant.subscription.planId}${tenant.subscription.billingInterval ? ` · ${tenant.subscription.billingInterval.toLowerCase()}` : ''}` : '—'}</td>
                      <td className="py-3.5 px-6"><span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded">{tenant.status}</span></td>
                      <td className="py-3.5 px-6 text-right space-x-3 whitespace-nowrap"><button onClick={() => void openAssignModal(tenant)} className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer">Assign plan…</button><button onClick={() => void openInvoiceModal(tenant)} className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer">Invoices…</button><button onClick={() => void permanentlyDeleteTenant(tenant)} className="text-xs font-semibold text-rose-700 hover:underline cursor-pointer">Delete workspace…</button></td>
                    </tr>
                  ))}
                  {platformTenants.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-neutral-500">No tenant records loaded. Check the API connection or onboard a restaurant first.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden mt-6">
            <div className="p-6 border-b border-neutral-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-neutral-900">Registered Accounts</h3>
                <p className="text-xs text-neutral-500 mt-0.5">Every account that registered — including those that have not yet provisioned a restaurant workspace. Newly created accounts appear here automatically.</p>
              </div>
              <button onClick={() => void refreshPlatformUsers()} className="rounded-lg border px-3 py-2 text-xs font-semibold">Refresh</button>
            </div>
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                    <th className="py-3 px-6 font-semibold">Name / Email</th>
                    <th className="py-3 px-6 font-semibold">Phone</th>
                    <th className="py-3 px-6 font-semibold">Tenant</th>
                    <th className="py-3 px-6 font-semibold">Role</th>
                    <th className="py-3 px-6 font-semibold">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {platformUsers.map((u) => (
                    <tr key={u.id} className="hover:bg-neutral-50/60">
                      <td className="py-3.5 px-6">
                        <p className="font-bold text-neutral-900">{u.fullName || '—'}</p>
                        <p className="font-mono text-xs text-neutral-500">{u.email}</p>
                      </td>
                      <td className="py-3.5 px-6 text-neutral-600">{u.phone || '—'}</td>
                      <td className="py-3.5 px-6 font-mono text-xs text-neutral-600">{u.hasTenant ? (u.tenantNames || []).join(', ') || u.tenantIds.join(', ') : <span className="text-amber-700 font-semibold">No workspace yet</span>}</td>
                      <td className="py-3.5 px-6 capitalize">{u.isPlatformAdmin ? 'Platform admin' : (u.memberships?.[0]?.role?.toLowerCase() || 'account')}</td>
                      <td className="py-3.5 px-6"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${u.hasTenant ? 'text-emerald-800 bg-emerald-50' : 'text-amber-800 bg-amber-50'}`}>{u.hasTenant ? 'Active' : 'Registered'}</span></td>
                    </tr>
                  ))}
                  {platformUsers.length === 0 && <tr><td colSpan={5} className="p-6 text-center text-neutral-500">No registered accounts found. Accounts appear here the moment someone signs up.</td></tr>}
                </tbody>
              </table>
            </div>
          </div>
        </>)}


        {/* Assign plan modal — visual plan cards instead of a typed prompt */}
        {assignModalTenant && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => setAssignModalTenant(null)}>
            <div className="bg-white rounded-2xl max-w-lg w-full p-6 space-y-4 shadow-2xl" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900">Assign plan — {assignModalTenant.name}</h3>
                  <p className="text-xs text-neutral-500 mt-0.5">Offline payment (bank / UPI) received outside the app? Pick the plan — the subscription activates and a PAID tax invoice is issued automatically.</p>
                </div>
                <button onClick={() => setAssignModalTenant(null)} className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer">×</button>
              </div>

              {assignModalTenant.subscription ? (
                <div className="rounded-lg bg-neutral-50 border border-neutral-200 p-3 text-xs text-neutral-700">
                  Current: <strong className="capitalize">{assignModalTenant.subscription.planId || 'none'}</strong>
                  {assignModalTenant.subscription.billingInterval ? ` · ${assignModalTenant.subscription.billingInterval.toLowerCase()}` : ''}
                  {assignModalTenant.subscription.status ? ` · ${assignModalTenant.subscription.status.toLowerCase()}` : ''}
                </div>
              ) : (
                <div className="rounded-lg bg-amber-50 border border-amber-200 p-3 text-xs text-amber-800">This restaurant has no subscription yet — plan enforcement blocks new orders until one is active.</div>
              )}

              <div className="space-y-2 max-h-56 overflow-y-auto">
                {assignPlans.map((plan) => {
                  const selected = assignPlanId === plan.id;
                  return (
                    <button
                      type="button"
                      key={plan.id}
                      onClick={() => setAssignPlanId(plan.id)}
                      className={`w-full text-left rounded-xl border p-3 transition-colors cursor-pointer ${selected ? 'border-emerald-700 bg-emerald-50 ring-1 ring-emerald-700' : 'border-neutral-200 hover:border-neutral-400 hover:bg-neutral-50'}`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className={`w-4 h-4 rounded-full border-2 inline-block ${selected ? 'border-emerald-700 bg-emerald-700' : 'border-neutral-300'}`} />
                          <div>
                            <p className="text-sm font-bold text-neutral-900">{plan.name}</p>
                            <p className="text-[11px] font-mono text-neutral-500">{plan.id}{plan.recommended ? ' · recommended' : ''}</p>
                          </div>
                        </div>
                        <p className="text-xs font-mono text-neutral-700 whitespace-nowrap">
                          ₹{((assignInterval === 'ANNUAL' ? plan.priceAnnualMinor : plan.priceMonthlyMinor) / 100).toFixed(0)}{assignInterval === 'ANNUAL' ? '/yr' : '/mo'}
                        </p>
                      </div>
                    </button>
                  );
                })}
                {assignPlans.length === 0 && <p className="py-4 text-sm text-neutral-500">Loading plan catalog…</p>}
              </div>

              <div className="flex gap-2">
                {(['MONTHLY', 'ANNUAL'] as const).map((interval) => (
                  <button
                    type="button"
                    key={interval}
                    onClick={() => setAssignInterval(interval)}
                    className={`flex-1 rounded-lg border px-3 py-2 text-xs font-bold cursor-pointer ${assignInterval === interval ? 'bg-neutral-900 text-white border-neutral-900' : 'border-neutral-300 text-neutral-700 hover:bg-neutral-50'}`}
                  >
                    {interval === 'MONTHLY' ? 'Monthly' : 'Annual (12 month period)'}
                  </button>
                ))}
              </div>

              {assignResult && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{assignResult}</div>}
              {assignError && <div className="rounded-lg border border-red-200 bg-red-50 p-3 text-xs font-semibold text-red-700">{assignError}</div>}

              <div className="flex items-center justify-between gap-3 pt-2 border-t border-neutral-100">
                <p className="text-[11px] text-neutral-500">
                  {selectedAssignPlan && assignModalTenant.subscription
                    ? (assignModalTenant.subscription.planId === assignPlanId && assignModalTenant.subscription.billingInterval === assignInterval
                      ? 'Same plan+interval already active → idempotent, no extra invoice.'
                      : `Changing from ${assignModalTenant.subscription.planId || 'none'} — period restarts from today.`)
                    : 'Subscription becomes ACTIVE from today.'}
                </p>
                <div className="flex gap-2 shrink-0">
                  <button onClick={() => setAssignModalTenant(null)} className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer">Close</button>
                  <button
                    disabled={assignBusy || !assignPlanId}
                    onClick={() => void submitAssignPlan()}
                    className="rounded-lg bg-emerald-800 px-4 py-2 text-xs font-bold text-white inline hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                  >
                    {assignBusy ? 'Assigning…' : 'Assign & issue invoice'}
                  </button>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Tenant invoices modal — list issued invoices and edit their details */}
        {invoiceTenant && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4" onClick={() => { if (!invoiceSaving) { setInvoiceTenant(null); setInvoiceEdit(null); } }}>
            <div className="bg-white rounded-2xl max-w-3xl w-full p-6 space-y-4 shadow-2xl max-h-[85vh] overflow-y-auto" onClick={(e) => e.stopPropagation()}>
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h3 className="font-bold text-sm text-neutral-900">Invoices — {invoiceTenant.name}</h3>
                  <p className="text-xs text-neutral-500 mt-0.5">Every tax invoice issued for this workspace. Edit details below — changes are audit-logged on the server.</p>
                </div>
                <button onClick={() => { if (!invoiceSaving) { setInvoiceTenant(null); setInvoiceEdit(null); } }} className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer">×</button>
              </div>

              {invoiceSaved && <div className="rounded-lg border border-emerald-200 bg-emerald-50 p-3 text-xs font-semibold text-emerald-800">{invoiceSaved}</div>}
              {invoiceError && <div className="rounded-lg border border-rose-200 bg-rose-50 p-3 text-xs font-semibold text-rose-700">{invoiceError}</div>}

              {tenantInvoices === null ? (
                <div className="p-6 text-sm text-neutral-500">Loading invoices…</div>
              ) : tenantInvoices.length === 0 ? (
                <div className="p-6 text-sm text-neutral-500">No invoices issued for this tenant yet. They are created when a plan is assigned or a checkout is approved.</div>
              ) : (
                <div className="overflow-x-auto text-xs border border-neutral-200 rounded-xl">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                        <th className="py-2.5 px-4 font-semibold">Invoice Number</th>
                        <th className="py-2.5 px-4 font-semibold">Date</th>
                        <th className="py-2.5 px-4 font-semibold">Plan</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Amount</th>
                        <th className="py-2.5 px-4 font-semibold">Status</th>
                        <th className="py-2.5 px-4 font-semibold text-right">Action</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-neutral-100">
                      {tenantInvoices.map((inv) => (
                        <tr key={inv.id} className={`transition-colors ${invoiceEdit?.id === inv.id ? 'bg-sky-50' : 'hover:bg-neutral-50/60'}`}>
                          <td className="py-2.5 px-4 font-mono font-bold text-neutral-900">{inv.invoiceNumber}</td>
                          <td className="py-2.5 px-4 font-mono text-neutral-600">{String(inv.date || '').slice(0, 10)}</td>
                          <td className="py-2.5 px-4 text-neutral-800">{inv.planName}</td>
                          <td className="py-2.5 px-4 font-mono font-bold text-neutral-900 text-right">{formatMinorCurrency(inv.amountMinor, inv.currency || 'INR')}</td>
                          <td className="py-2.5 px-4"><span className={`text-[11px] font-semibold px-2 py-0.5 rounded ${inv.status === 'PAID' ? 'text-emerald-800 bg-emerald-50' : inv.status === 'VOID' ? 'text-neutral-500 bg-neutral-100' : 'text-amber-800 bg-amber-50'}`}>{inv.status}</span></td>
                          <td className="py-2.5 px-4 text-right whitespace-nowrap">
                            <button
                              onClick={() => setInvoiceEdit(invoiceEdit?.id === inv.id ? null : { id: inv.id, invoiceNumber: inv.invoiceNumber, date: String(inv.date || '').slice(0, 10), amountRupees: String((Number(inv.amountMinor) || 0) / 100), currency: inv.currency || 'INR', status: inv.status || 'PAID', planName: inv.planName || '', notes: inv.notes || '' })}
                              className="text-xs font-semibold text-sky-700 hover:underline cursor-pointer"
                            >
                              {invoiceEdit?.id === inv.id ? 'Close editor' : 'Edit details'}
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {invoiceEdit && (
                <div className="rounded-xl border border-sky-200 bg-sky-50/50 p-4 space-y-3">
                  <p className="text-xs font-bold text-sky-900">Edit invoice <span className="font-mono">{invoiceEdit.invoiceNumber}</span></p>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Invoice number</span>
                      <input value={invoiceEdit.invoiceNumber} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, invoiceNumber: e.target.value }))} maxLength={40} className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    </label>
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Date</span>
                      <input type="date" value={invoiceEdit.date} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, date: e.target.value }))} className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
                    </label>
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Amount (₹)</span>
                      <input type="number" min="0" step="1" value={invoiceEdit.amountRupees} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, amountRupees: e.target.value }))} className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    </label>
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Currency</span>
                      <input value={invoiceEdit.currency} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, currency: e.target.value.toUpperCase().slice(0, 3) }))} maxLength={3} className="w-full rounded-lg border border-neutral-300 px-3 py-2 font-mono" />
                    </label>
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Status</span>
                      <select value={invoiceEdit.status} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, status: e.target.value }))} className="w-full rounded-lg border border-neutral-300 px-3 py-2">
                        <option value="PAID">PAID</option>
                        <option value="OPEN">OPEN</option>
                        <option value="VOID">VOID</option>
                      </select>
                    </label>
                    <label className="space-y-1 block"><span className="font-semibold text-neutral-600">Plan description</span>
                      <input value={invoiceEdit.planName} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, planName: e.target.value }))} maxLength={80} className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
                    </label>
                    <label className="space-y-1 block sm:col-span-2"><span className="font-semibold text-neutral-600">Notes (accounting)</span>
                      <textarea value={invoiceEdit.notes} onChange={(e) => setInvoiceEdit((p: any) => ({ ...p, notes: e.target.value }))} rows={2} maxLength={500} className="w-full rounded-lg border border-neutral-300 px-3 py-2" />
                    </label>
                  </div>
                  <div className="flex justify-end gap-2 pt-1 border-t border-sky-100">
                    <button disabled={invoiceSaving} onClick={() => setInvoiceEdit(null)} className="rounded-lg border border-neutral-300 px-4 py-2 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer">Cancel</button>
                    <button disabled={invoiceSaving} onClick={() => void saveInvoiceEdit()} className="rounded-lg bg-sky-700 px-4 py-2 text-xs font-bold text-white hover:bg-sky-800 disabled:opacity-50 cursor-pointer">{invoiceSaving ? 'Saving…' : 'Save invoice'}</button>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* Typed-phrase destructive confirm — replaces the old window.prompt flow */}
        <PhraseConfirmModal
          config={phraseConfirm}
          busy={phraseBusy}
          onCancel={() => { if (!phraseBusy) setPhraseConfirm(null); }}
          onConfirm={runPhraseConfirm}
        />

        {/* Webhook Logs tab removed: it only ever displayed a hardcoded example payload.
            Inbound gateway events are recorded in the Audit Trail (actor webhook_gateway). */}

        {/* Tab 4: Audit Trail */}
        {activeTab === 'AUDIT' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
            <div className="p-6 border-b border-neutral-200 flex items-center justify-between gap-3">
              <div>
                <h3 className="font-bold text-sm text-neutral-900">Immutable Audit Trail</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Persisted server audit events (GET /admin/audit, newest first), merged with in-session events.
                  {' '}Events marked SESSION ONLY exist in this browser session and are not yet on the server.
                </p>
              </div>
              <button
                onClick={() => void refreshAudit()}
                disabled={auditLoading}
                className="px-3 py-2 rounded-lg border border-neutral-200 text-xs font-semibold disabled:opacity-50 shrink-0"
              >
                <RefreshCw className={`inline w-3.5 h-3.5 mr-1 ${auditLoading ? 'animate-spin' : ''}`} />Refresh
              </button>
            </div>

            {auditError && (
              <div className="m-5 p-3 rounded-lg border border-amber-200 bg-amber-50 text-amber-900 text-xs">
                {auditError} Showing in-session events only — they have not been confirmed by the server.
              </div>
            )}

            <div className="divide-y divide-neutral-100 text-xs">
              {mergedAuditEvents.map((ae) => (
                <div key={ae.id} className="p-4 flex items-center justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <span className="font-mono font-bold text-neutral-900">{ae.action}</span>
                      <span className="text-neutral-400 font-mono">·</span>
                      <span className="text-neutral-600">{ae.actor}</span>
                      {(ae as any).sessionOnly && (
                        <span className="text-[10px] font-mono font-bold text-neutral-500 bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded">
                          SESSION ONLY
                        </span>
                      )}
                    </div>
                    <p className="text-neutral-500 text-[11px] mt-0.5">{ae.details}</p>
                  </div>
                  <span className="font-mono text-neutral-400 text-[11px] shrink-0">
                    {new Date(ae.timestamp).toLocaleString()}
                  </span>
                </div>
              ))}
              {mergedAuditEvents.length === 0 && (
                <div className="p-8 text-center text-sm text-neutral-500">
                  {auditLoading ? 'Loading the audit trail…' : 'No audit events to show.'}
                </div>
              )}
            </div>
          </div>
        )}

        {/* Website Inbox: contact-form submissions + public reviews (both editable) */}
        {activeTab === 'INBOX' && (
          <div className="space-y-6">
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-4 border-b border-neutral-100">
                <div>
                  <h3 className="font-bold text-base text-neutral-900 flex items-center gap-2">
                    <Inbox className="w-4 h-4 text-sky-600" />
                    Website Inbox &amp; Reviews
                  </h3>
                  <p className="text-xs text-neutral-500 mt-1">
                    Contact-form messages and public homepage reviews. Everything here is read from and written to the
                    server, so the public site always matches this list.
                  </p>
                </div>
                <button
                  onClick={() => void refreshInbox()}
                  disabled={inboxLoading}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 disabled:opacity-50 cursor-pointer"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${inboxLoading ? 'animate-spin' : ''}`} />
                  Refresh
                </button>
              </div>

              {inboxError && (
                <div className="mt-4 p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2" role="alert">
                  <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                  <span>{inboxError}</span>
                </div>
              )}
              {inboxMessage && (
                <div className="mt-4 p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-900 rounded-xl text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>{inboxMessage}</span>
                </div>
              )}
            </div>

            {/* Contact-form submissions */}
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex items-center justify-between">
                <div>
                  <h4 className="font-bold text-sm text-neutral-900">Contact-form messages</h4>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Submitted from the public homepage contact form.
                  </p>
                </div>
                <span className="text-[11px] font-mono font-bold text-neutral-600 bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded">
                  {inboxContacts?.length ?? 0} TOTAL
                </span>
              </div>

              {inboxLoading && inboxContacts === null ? (
                <div className="p-8 text-center text-sm text-neutral-500">Loading messages…</div>
              ) : (inboxContacts?.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-sm text-neutral-500">
                  No contact messages yet. Submissions from the homepage appear here.
                </div>
              ) : (
                <div className="divide-y divide-neutral-100">
                  {inboxContacts!.map((c) => (
                    <div key={c.id} className="p-5 flex flex-col sm:flex-row sm:items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-neutral-900">{c.name}</span>
                          {c.subject && (
                            <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              {c.subject}
                            </span>
                          )}
                          {c.email && <span className="text-xs text-neutral-600">{c.email}</span>}
                          {c.phone && <span className="text-xs text-neutral-600">{c.phone}</span>}
                          <span className="text-[10px] font-mono text-neutral-400">
                            {new Date(c.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1.5 text-xs text-neutral-700 whitespace-pre-wrap break-words">{c.message}</p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {c.email && (
                          <a
                            href={`mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent('Re: your RestaurantOS enquiry')}`}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-emerald-200 bg-emerald-50 text-emerald-900 hover:bg-emerald-100"
                          >
                            Reply
                          </a>
                        )}
                        <button
                          onClick={() => void deleteContact(c.id)}
                          disabled={inboxBusyId === c.id}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-50 cursor-pointer ${
                            inboxConfirmId === c.id
                              ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
                              : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {inboxBusyId === c.id ? 'Deleting…' : inboxConfirmId === c.id ? 'Confirm delete' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Public reviews */}
            <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm overflow-hidden">
              <div className="px-6 py-4 border-b border-neutral-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="font-bold text-sm text-neutral-900">Homepage reviews</h4>
                  <p className="text-xs text-neutral-500 mt-0.5">
                    Shown in the scrolling review strip. Seeded reviews can be edited or removed; signed-in customers add
                    their own with their account name.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[11px] font-mono font-bold text-neutral-600 bg-neutral-100 border border-neutral-200 px-2 py-0.5 rounded">
                    {inboxReviews?.length ?? 0} TOTAL
                  </span>
                  <button
                    onClick={() => openReviewEditor()}
                    className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 cursor-pointer"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    Add review
                  </button>
                </div>
              </div>

              {inboxLoading && inboxReviews === null ? (
                <div className="p-8 text-center text-sm text-neutral-500">Loading reviews…</div>
              ) : (inboxReviews?.length ?? 0) === 0 ? (
                <div className="p-8 text-center text-sm text-neutral-500">No reviews yet.</div>
              ) : (
                <div className="divide-y divide-neutral-100">
                  {inboxReviews!.map((r) => (
                    <div key={r.id} className="p-5 flex flex-col sm:flex-row sm:items-start gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-neutral-900">{r.name}</span>
                          <span className="text-xs text-amber-600 font-semibold">
                            {'★'.repeat(Math.max(0, Math.min(5, Number(r.rating) || 0)))}
                            <span className="text-neutral-300">
                              {'★'.repeat(Math.max(0, 5 - Math.min(5, Number(r.rating) || 0)))}
                            </span>
                          </span>
                          {r.userId ? (
                            <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded">
                              VERIFIED ACCOUNT
                            </span>
                          ) : (
                            <span className="text-[10px] font-mono font-bold text-neutral-500 bg-neutral-100 border border-neutral-200 px-1.5 py-0.5 rounded">
                              SEEDED
                            </span>
                          )}
                          <span className="text-[10px] font-mono text-neutral-400">
                            {new Date(r.createdAt).toLocaleString()}
                          </span>
                        </div>
                        {r.comment && (
                          <p className="mt-1.5 text-xs text-neutral-700 whitespace-pre-wrap break-words">{r.comment}</p>
                        )}
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          onClick={() => openReviewEditor(r)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border border-neutral-200 bg-white hover:bg-neutral-50 cursor-pointer"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          Edit
                        </button>
                        <button
                          onClick={() => void deleteReview(r.id)}
                          disabled={inboxBusyId === r.id}
                          className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-lg border disabled:opacity-50 cursor-pointer ${
                            inboxConfirmId === r.id
                              ? 'border-rose-600 bg-rose-600 text-white hover:bg-rose-700'
                              : 'border-rose-200 bg-rose-50 text-rose-800 hover:bg-rose-100'
                          }`}
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          {inboxBusyId === r.id ? 'Deleting…' : inboxConfirmId === r.id ? 'Confirm delete' : 'Delete'}
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {/* Review editor modal */}
            {reviewEditorOpen && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-neutral-900/50 backdrop-blur-sm">
                <form
                  onSubmit={saveReview}
                  className="w-full max-w-lg bg-white rounded-2xl shadow-2xl border border-neutral-200 overflow-hidden"
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="review-editor-title"
                >
                  <div className="flex items-center justify-between px-6 py-4 border-b border-neutral-100">
                    <h3 id="review-editor-title" className="font-bold text-base text-neutral-900">
                      {reviewEditorId ? 'Edit review' : 'Add review'}
                    </h3>
                    <button
                      type="button"
                      onClick={() => setReviewEditorOpen(false)}
                      className="p-1.5 rounded-lg hover:bg-neutral-100 cursor-pointer"
                      aria-label="Close"
                    >
                      <X className="w-4 h-4 text-neutral-500" />
                    </button>
                  </div>

                  <div className="p-6 space-y-4 text-xs">
                    <div>
                      <label className="block font-semibold text-neutral-700 mb-1">Reviewer name</label>
                      <input
                        type="text"
                        value={reviewForm.name}
                        onChange={(e) => setReviewForm((f) => ({ ...f, name: e.target.value }))}
                        maxLength={120}
                        required
                        className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                        placeholder="e.g. Rahul Sharma"
                      />
                    </div>

                    <div>
                      <label className="block font-semibold text-neutral-700 mb-1">Rating</label>
                      <div className="flex items-center gap-1">
                        {[1, 2, 3, 4, 5].map((st) => (
                          <button
                            type="button"
                            key={st}
                            onClick={() => setReviewForm((f) => ({ ...f, rating: st }))}
                            aria-label={st + ' star'}
                            aria-pressed={st <= reviewForm.rating}
                            className="p-1 cursor-pointer"
                          >
                            <span className={st <= reviewForm.rating ? 'text-amber-500' : 'text-neutral-300'}>★</span>
                          </button>
                        ))}
                        <span className="ml-2 text-xs text-neutral-600">{reviewForm.rating}/5</span>
                      </div>
                    </div>

                    <div>
                      <label className="block font-semibold text-neutral-700 mb-1">Review text</label>
                      <textarea
                        value={reviewForm.comment}
                        onChange={(e) => setReviewForm((f) => ({ ...f, comment: e.target.value }))}
                        maxLength={500}
                        rows={4}
                        className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                        placeholder="What did this owner say?"
                      />
                      <p className="mt-1 text-[10px] text-neutral-500">{reviewForm.comment.length}/500</p>
                    </div>

                    {reviewFormError && (
                      <div className="p-3 bg-rose-50 border border-rose-200 text-rose-800 rounded-lg font-semibold">
                        {reviewFormError}
                      </div>
                    )}
                  </div>

                  <div className="flex items-center justify-end gap-2 px-6 py-4 bg-neutral-50 border-t border-neutral-100">
                    <button
                      type="button"
                      onClick={() => setReviewEditorOpen(false)}
                      className="px-4 py-2 text-xs font-semibold rounded-lg border border-neutral-200 bg-white hover:bg-neutral-100 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={reviewSaving}
                      className="px-4 py-2 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                    >
                      {reviewSaving ? 'Saving…' : reviewEditorId ? 'Save changes' : 'Add review'}
                    </button>
                  </div>
                </form>
              </div>
            )}
          </div>
        )}

        {/* Tab 5: Automated Verification Suite */}
        {activeTab === 'TESTS' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="font-bold text-base text-neutral-900">Platform Live Health Probes</h3>
                  <span
                    className={`text-xs font-mono font-bold px-2.5 py-0.5 rounded border ${
                      probes.length === HEALTH_PROBES.length && probes.every((p) => p.status === 'PASS') && !probesRunning
                        ? 'text-emerald-800 bg-emerald-50 border-emerald-200'
                        : 'text-neutral-700 bg-neutral-100 border-neutral-200'
                    }`}
                  >
                    {probesRunning
                      ? `RUNNING ${probes.length}/${HEALTH_PROBES.length}`
                      : probesRanAt
                        ? `${probes.filter((p) => p.status === 'PASS').length} / ${HEALTH_PROBES.length} PASSING`
                        : 'NOT RUN YET'}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Real HTTP probes against live platform endpoints, with measured round-trip latency
                  {probesRanAt ? ` · last run ${new Date(probesRanAt).toLocaleTimeString()}` : ''}
                  . This checks API reachability and response shape; the repository's automated test suite runs separately and is not executed from this console.
                </p>
              </div>

              <button
                onClick={() => void runProbes()}
                disabled={probesRunning}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-2 cursor-pointer shadow-sm disabled:opacity-50"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${probesRunning ? 'animate-spin' : ''}`} />
                <span>{probesRunning ? 'Probing endpoints…' : 'Re-Run Live Probes'}</span>
              </button>
            </div>

            {/* Live probe results — one row per real HTTP request */}
            <div className="space-y-2 text-xs">
              {probes.length === 0 && !probesRunning && (
                <p className="text-neutral-500">No probe run yet. Use "Re-Run Live Probes" to execute them against the live API.</p>
              )}
              {HEALTH_PROBES.map((probe) => {
                const result = probes.find((p) => p.id === probe.id);
                return (
                  <div key={probe.id} className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                    <div className="flex items-center gap-2.5">
                      {result ? (
                        result.status === 'PASS' ? (
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        ) : (
                          <AlertTriangle className="w-3.5 h-3.5 text-rose-600 shrink-0" />
                        )
                      ) : probesRunning ? (
                        <RefreshCw className="w-3.5 h-3.5 animate-spin text-neutral-400 shrink-0" />
                      ) : (
                        <Activity className="w-3.5 h-3.5 text-neutral-400 shrink-0" />
                      )}
                      <div>
                        <p className="font-semibold text-neutral-900">{probe.label}</p>
                        <p className="font-mono text-[11px] text-neutral-500">GET /api{probe.path}</p>
                      </div>
                    </div>
                    <div className="sm:text-right shrink-0">
                      <p className={`font-mono font-bold ${result?.status === 'PASS' ? 'text-emerald-700' : result ? 'text-rose-700' : 'text-neutral-400'}`}>
                        {result ? result.status : 'PENDING'}
                      </p>
                      <p className="font-mono text-[11px] text-neutral-500">
                        {result ? `${result.latencyMs} ms` : 'not run'}
                        {result?.detail ? ` · ${result.detail}` : ''}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Tab 5: CMS Platform Website Customizer */}
        {activeTab === 'CMS' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <div className="flex items-center gap-2">
                  <Globe className="w-4 h-4 text-purple-700" />
                  <h3 className="text-base font-bold text-neutral-900">
                    Platform Website CMS & Global Customizer
                  </h3>
                  <span className="text-[10px] font-mono font-bold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                    ROOT HOMEPAGE
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Full control over the SaaS marketing homepage copy, hero photography, announcement alerts, stats, and conversion CTAs.
                </p>
                <p className={`text-[11px] font-mono mt-1 ${cmsLoadError ? 'text-rose-700' : 'text-neutral-500'}`}>
                  {cmsLoadError
                    ? `Saved configuration not loaded: ${cmsLoadError} — the form shows current in-app values.`
                    : cmsLoading
                      ? 'Loading saved configuration from the server…'
                      : cmsPersistedAt
                        ? `Persisted server configuration loaded · last saved ${new Date(cmsPersistedAt).toLocaleString()}`
                        : 'No saved configuration on the server yet — the form shows current defaults; saving will persist them.'}
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => window.open('/', '_blank', 'noopener,noreferrer')}
                  title="Opens the live public homepage in a new tab"
                  className="px-3.5 py-1.5 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-2xs"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview Live Homepage</span>
                </button>
              </div>
            </div>

            {cmsSavedToast && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <Check className="w-4 h-4 text-emerald-600" />
                <span>
                  Saved to the server and applied to the homepage — the stored configuration now survives reloads.
                </span>
              </div>
            )}

            {cmsSaveError && (
              <div className="p-3.5 bg-rose-50 border border-rose-200 text-rose-800 rounded-xl text-xs font-semibold flex items-center gap-2" role="alert">
                <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0" />
                <span>{cmsSaveError}</span>
              </div>
            )}

            <form onSubmit={handleSaveCmsConfig} className="space-y-6 text-xs">
              {/* SECTION: Hero Photography */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <Sparkles className="w-4 h-4 text-emerald-800" />
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Hero Section Photograph & Visuals
                  </h4>
                </div>

                <ImageUploadPicker
                  label="Platform Hero Banner Image (Upload custom high-res photography, pick from presets, or enter URL)"
                  currentImageUrl={cmsHeroImage}
                  onImageChange={(url) => setCmsHeroImage(url)}
                  type="BANNER"
                  helpText="Displayed prominently on the marketing landing page hero block."
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Platform Brand Name
                    </label>
                    <input
                      type="text"
                      required
                      value={cmsBrandName}
                      onChange={(e) => setCmsBrandName(e.target.value)}
                      placeholder="RestaurantOS"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Hero Badge Tag
                    </label>
                    <input
                      type="text"
                      required
                      value={cmsBadge}
                      onChange={(e) => setCmsBadge(e.target.value)}
                      placeholder="AUTOMATED RESTAURANT SAAS · SELF-SERVICE PROVISIONING"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION: Headlines & Copy */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Hero Headline & Narrative Copy
                  </h4>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Main Headline (H1)
                  </label>
                  <input
                    type="text"
                    required
                    value={cmsHeadline}
                    onChange={(e) => setCmsHeadline(e.target.value)}
                    placeholder="The operating system for modern restaurants."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-semibold"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Hero Subtitle / Description
                  </label>
                  <textarea
                    rows={2}
                    required
                    value={cmsSubtitle}
                    onChange={(e) => setCmsSubtitle(e.target.value)}
                    placeholder="From instant subscription checkout to automated workspace delivery..."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Primary CTA Button Label
                    </label>
                    <input
                      type="text"
                      required
                      value={cmsCtaText}
                      onChange={(e) => setCmsCtaText(e.target.value)}
                      placeholder="Deploy Your Restaurant"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-semibold text-emerald-800"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Promotional Offer Banner Copy
                    </label>
                    <input
                      type="text"
                      value={cmsOffer}
                      onChange={(e) => setCmsOffer(e.target.value)}
                      placeholder="Flat 17% savings on all annual subscriptions. Zero onboarding fees."
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />

                   <div>
                     <label className="block font-semibold text-neutral-700 mb-1">
                       Pricing Comparison Matrix (JSON array of capability/values rows)
                     </label>
                     <textarea
                       value={cmsComparisonMatrix}
                       onChange={(e) => setCmsComparisonMatrix(e.target.value)}
                       rows={6}
                       placeholder='[{"capability":"Touch-Optimized POS Terminal","values":["✓","✓","✓"]}]'
                       className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                     />
                     <p className="mt-1 text-[10px] text-neutral-500">
                       Columns follow the live plan catalog. One entry per capability row; values array length should match the number of plans. Leave empty to use defaults.
                     </p>
                   </div>
                  </div>
                </div>
              </div>

              {/* SECTION: Global Announcement Alert */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center justify-between border-b border-neutral-200/60 pb-2">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-purple-700" />
                    <h4 className="font-bold text-neutral-900 text-sm">
                      Top Announcement Ribbon
                    </h4>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={cmsAnnouncementActive}
                      onChange={(e) => setCmsAnnouncementActive(e.target.checked)}
                      className="w-4 h-4 text-emerald-800 rounded focus:ring-emerald-700 cursor-pointer"
                    />
                    <span className="font-semibold text-neutral-700">Display Top Announcement</span>
                  </label>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Announcement Text
                  </label>
                  <input
                    type="text"
                    value={cmsAnnouncement}
                    onChange={(e) => setCmsAnnouncement(e.target.value)}
                    placeholder="New Release: Multi-kitchen ticket routing & contactless QR menus are now active!"
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                </div>
              </div>

              {/* SECTION: Key Performance Metrics */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Homepage Trust Metrics (Stats Strip)
                  </h4>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div className="p-3 bg-white rounded-lg border border-neutral-200 space-y-2">
                    <label className="block font-semibold text-neutral-700 text-[11px]">Metric 1</label>
                    <input
                      type="text"
                      value={cmsStat1Val}
                      onChange={(e) => setCmsStat1Val(e.target.value)}
                      placeholder="< 3s"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-xs font-mono font-bold"
                    />
                    <input
                      type="text"
                      value={cmsStat1Label}
                      onChange={(e) => setCmsStat1Label(e.target.value)}
                      placeholder="Automated Provisioning"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-[11px]"
                    />
                  </div>

                  <div className="p-3 bg-white rounded-lg border border-neutral-200 space-y-2">
                    <label className="block font-semibold text-neutral-700 text-[11px]">Metric 2</label>
                    <input
                      type="text"
                      value={cmsStat2Val}
                      onChange={(e) => setCmsStat2Val(e.target.value)}
                      placeholder="100%"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-xs font-mono font-bold"
                    />
                    <input
                      type="text"
                      value={cmsStat2Label}
                      onChange={(e) => setCmsStat2Label(e.target.value)}
                      placeholder="Tenant Isolation"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-[11px]"
                    />
                  </div>

                  <div className="p-3 bg-white rounded-lg border border-neutral-200 space-y-2">
                    <label className="block font-semibold text-neutral-700 text-[11px]">Metric 3</label>
                    <input
                      type="text"
                      value={cmsStat3Val}
                      onChange={(e) => setCmsStat3Val(e.target.value)}
                      placeholder="0%"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-xs font-mono font-bold"
                    />
                    <input
                      type="text"
                      value={cmsStat3Label}
                      onChange={(e) => setCmsStat3Label(e.target.value)}
                      placeholder="Floating-Point Drift"
                      className="w-full px-2 py-1 bg-neutral-50 border border-neutral-200 rounded text-[11px]"
                    />
                  </div>
                </div>
              </div>

              {/* SECTION: Contact & Support */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Platform Support & Operator Contact
                  </h4>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Support Email</label>
                    <input
                      type="email"
                      value={cmsSupportEmail}
                      onChange={(e) => setCmsSupportEmail(e.target.value)}
                      placeholder="support@restaurantos.internal"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Support Helpline</label>
                    <input
                      type="tel"
                      value={cmsSupportPhone}
                      onChange={(e) => setCmsSupportPhone(e.target.value)}
                      placeholder="+91 1800 200 4000"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Support Hours</label>
                    <input
                      type="text"
                      value={cmsSupportHours}
                      onChange={(e) => setCmsSupportHours(e.target.value)}
                      placeholder="Mon–Sat, 9:30 AM – 6:30 PM IST"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Office / Address</label>
                    <input
                      type="text"
                      value={cmsSupportOffice}
                      onChange={(e) => setCmsSupportOffice(e.target.value)}
                      placeholder="Ambikapur, Chhattisgarh, India"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>
                </div>
              </div>

              {/* Submit Action */}
              <div className="flex justify-end gap-3 pt-3 border-t border-neutral-200">
                <button
                  type="submit"
                  disabled={cmsSaving}
                  className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  <RefreshCw className={`w-4 h-4 ${cmsSaving ? 'animate-spin' : ''}`} />
                  <span>{cmsSaving ? 'Saving to server…' : 'Save Platform Website Settings'}</span>
                </button>
              </div>
            </form>
          </div>
        )}
      </div>
    </main>
  </div>
  );
}
