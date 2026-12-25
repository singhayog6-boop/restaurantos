/**
 * Screen 1: Marketing Homepage
 * Follows anti-slop guidelines: warm neutral canvas, restrained green accent, zero-pill metadata.
 */

import { useEffect, useRef, useState } from 'react';
import { useStore } from '../../lib/store';
import {
  Monitor, CookingPot, QrCode, ArrowRight, LogIn,
  MoreVertical, Layers3, HeartHandshake, HelpCircle, Scale, Gift, ShieldCheck,
  Star, Mail, Phone, MapPin, Clock, MessageSquare, Send,
} from 'lucide-react';
import heroInteriorImg from '../../assets/images/hero_restaurant_interior_1792382622730.webp';
import { CookieConsentBanner } from '../common/CookieConsentBanner';

export function MarketingHome() {
  const { setCurrentScreen, platformConfig, user } = useStore();
  const [menuOpen, setMenuOpen] = useState(false);
  const [cookieConsent, setCookieConsent] = useState<'granted' | 'declined' | null>(null);

  // Contact us form
  const [contactName, setContactName] = useState('');
  const [contactPhone, setContactPhone] = useState('');
  const [contactEmail, setContactEmail] = useState('');
  const [contactSubject, setContactSubject] = useState('General enquiry');
  const [contactMessage, setContactMessage] = useState('');
  const [contactBusy, setContactBusy] = useState(false);
  const [contactStatus, setContactStatus] = useState<string | null>(null);

  // Reviews
  const [reviews, setReviews] = useState<Array<{ id: string; name: string; rating: number; comment: string; createdAt: string; verified?: boolean; isMine?: boolean }>>([]);
  const reviewName = user?.fullName || user?.email || '';
  const [reviewRating, setReviewRating] = useState(5);
  const [reviewComment, setReviewComment] = useState('');
  const [reviewBusy, setReviewBusy] = useState(false);
  const [reviewStatus, setReviewStatus] = useState<string | null>(null);

  // All reviews (including seeded Indian reviews) come from the server so Super Admin
  // can edit / delete / add them and the homepage always matches the backend.
  const allReviews = reviews;
  // One review per account: when the signed-in user already has one, this form edits it.
  const myReview = reviews.find((r) => r.isMine);

  const loadReviews = async () => {
    try {
      const list = await (await import('../../lib/api')).api.platformReviews();
      setReviews(Array.isArray(list) ? list : []);
    } catch { setReviews([]); }
  };

  useEffect(() => { void loadReviews(); }, []);

  // Show the account holder's existing review in the form so they can update it.
  useEffect(() => {
    if (!myReview) return;
    setReviewRating(Number(myReview.rating) || 5);
    setReviewComment(myReview.comment || '');
  }, [myReview?.id, myReview?.rating, myReview?.comment]);

  // Prefill the contact form from the signed-in account (name + email only).
  useEffect(() => {
    if (!user) return;
    setContactName((prev) => prev || user.fullName || '');
    setContactEmail((prev) => prev || user.email || '');
    setContactPhone((prev) => prev || user.phone || '');
  }, [user]);

  const handleContactSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!contactName.trim() || !contactPhone.trim() || !contactEmail.trim() || !contactMessage.trim() || contactBusy) return;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(contactEmail.trim())) {
      setContactStatus('Please enter a valid email address.');
      return;
    }
    setContactBusy(true);
    setContactStatus(null);
    try {
      await (await import('../../lib/api')).api.platformContact({ name: contactName.trim(), phone: contactPhone.trim(), email: contactEmail.trim(), subject: contactSubject, message: contactMessage.trim() });
      setContactStatus('Thanks! We received your message and will get back to you within one business day.');
      setContactMessage('');
      setContactSubject('General enquiry');
      // Keep the account details in place for a signed-in sender so a follow-up is one click.
      setContactName(user?.fullName || contactName);
      setContactEmail(user?.email || contactEmail);
      setContactPhone(user?.phone || contactPhone);
    } catch (err: any) {
      setContactStatus(err?.message || 'Could not send your message. Please try again.');
    } finally { setContactBusy(false); }
  };

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!user) {
      setReviewStatus('Please create an account and sign in to leave a review.');
      setCurrentScreen('auth');
      return;
    }
    if (!reviewName.trim() || reviewBusy) return;
    setReviewBusy(true);
    setReviewStatus(null);
    try {
      await (await import('../../lib/api')).api.platformSubmitReview({ rating: reviewRating, comment: reviewComment.trim() || undefined });
      setReviewStatus(myReview ? 'Your review has been updated.' : 'Thanks for your review!');
      if (!myReview) { setReviewComment(''); setReviewRating(5); }
      await loadReviews();
    } catch (err: any) {
      if (err?.message?.includes('sign in') || err?.status === 401) {
        setReviewStatus('Please sign in to leave a review.');
        setCurrentScreen('auth');
      } else {
        setReviewStatus(err?.message || 'Could not submit your review.');
      }
    } finally { setReviewBusy(false); }
  };

  const cookieGranted = () => {
    setCookieConsent('granted');
    try { localStorage.setItem('ros_cookie_consent', JSON.stringify({ granted: true, timestamp: Date.now() })); } catch { /* ignore */ }
  };
  const cookieDeclined = () => {
    setCookieConsent('declined');
    try { localStorage.setItem('ros_cookie_consent', JSON.stringify({ granted: false, timestamp: Date.now() })); } catch { /* ignore */ }
  };

  const menuRef = useRef<HTMLDivElement>(null);

  const heroImage = platformConfig.heroImageUrl || heroInteriorImg;

  // Close the three-dot menu on outside click / Escape.
  useEffect(() => {
    if (!menuOpen) return;
    const onDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setMenuOpen(false);
    };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false); };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [menuOpen]);

  const menuLinks = [
    { key: 'features', label: 'Features', icon: <Layers3 className="w-4 h-4" /> },
    { key: 'about', label: 'About Us', icon: <HeartHandshake className="w-4 h-4" /> },
    { key: 'faq', label: 'FAQs', icon: <HelpCircle className="w-4 h-4" /> },
    { key: 'terms', label: 'Terms & Conditions', icon: <Scale className="w-4 h-4" /> },
    { key: 'privacy', label: 'Privacy Policy', icon: <ShieldCheck className="w-4 h-4" /> },
  ];

  const goFromMenu = (screen: string) => { setMenuOpen(false); setCurrentScreen(screen); };

  return (
    <>
      <div className="min-h-screen bg-canvas text-neutral-900">
        {/* Top Global Announcement Ribbon */}
      {platformConfig.announcementActive && platformConfig.announcement && (
        <div className="bg-emerald-900 text-white px-4 py-2.5 text-xs text-center border-b border-emerald-800 shadow-2xs font-medium flex items-center justify-center gap-2 flex-wrap">
          <span aria-hidden="true" className="h-1.5 w-1.5 rounded-full bg-emerald-300" />
          <span>{platformConfig.announcement}</span>
        </div>
      )}

      {/* Header utility: three-dot quick links menu (top-right) */}
      <div className="max-w-7xl mx-auto px-6 pt-5 flex items-center justify-end">
        <div className="relative" ref={menuRef}>
          <button
            type="button"
            onClick={() => setMenuOpen((v) => !v)}
            aria-haspopup="menu"
            aria-expanded={menuOpen}
            aria-label="More links"
            title="More links"
            className="h-10 w-10 rounded-lg border border-neutral-200 bg-white text-neutral-500 shadow-sm flex items-center justify-center transition-colors hover:text-emerald-800 hover:border-emerald-300 cursor-pointer"
          >
            <MoreVertical className="w-5 h-5" />
          </button>

          {menuOpen && (
            <>
              {/* Mobile: bottom sheet */}
              <div
                className="fixed inset-0 z-40 bg-black/30 sm:hidden"
                onClick={() => setMenuOpen(false)}
                aria-hidden="true"
              />
              <div
                role="menu"
                aria-label="Explore RestaurantOS"
                className="fixed inset-x-0 bottom-0 z-50 w-full rounded-t-2xl border-t border-neutral-200 bg-white py-2 shadow-xl sm:inset-x-auto sm:bottom-auto sm:right-0 sm:top-12 sm:w-56 sm:rounded-xl sm:border"
              >
                <p className="px-4 pt-1.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-neutral-400">Explore RestaurantOS</p>
                {menuLinks.map((link) => (
                  <button
                    key={link.key}
                    role="menuitem"
                    onClick={() => goFromMenu(link.key)}
                    className="w-full flex items-center gap-2.5 px-4 py-3 text-left text-sm text-neutral-700 transition-colors hover:bg-neutral-50 hover:text-emerald-900 cursor-pointer"
                  >
                    <span className="text-emerald-700">{link.icon}</span>
                    {link.label}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      </div>

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-6 pt-12 pb-20">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-12 items-center">
          <div className="lg:col-span-7 space-y-6 stagger-in">
            <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-800 uppercase font-mono">
              <span>{platformConfig.badgeText || 'AUTOMATED RESTAURANT SAAS · SELF-SERVICE PROVISIONING'}</span>
            </div>

            <h1 className="text-4xl sm:text-5xl lg:text-6xl font-bold tracking-tight text-neutral-900 leading-[1.1] max-w-2xl">
              {platformConfig.headline}
            </h1>

            {platformConfig.tagline && <p className="-mt-3 text-sm font-semibold tracking-wide text-emerald-800">{platformConfig.tagline}</p>}

            <p className="text-lg text-neutral-600 leading-relaxed max-w-xl">
              {platformConfig.description}
            </p>

            {platformConfig.promotionalOffer && (
              <div className="p-3 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-semibold text-emerald-800 max-w-xl">
                <span className="inline-flex items-center gap-2"><Gift className="h-4 w-4 shrink-0" aria-hidden="true" />{platformConfig.promotionalOffer}</span>
              </div>
            )}

            <div className="flex flex-wrap items-center gap-4 pt-2">
              <button
                onClick={() => setCurrentScreen(user ? 'overview' : 'auth')}
                className="px-6 py-3 text-base font-medium text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors shadow-sm flex items-center gap-2 cursor-pointer"
              >
                <span>{user ? 'Open dashboard' : (platformConfig.ctaText || 'Deploy Your Restaurant')}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
              <button
                onClick={() => setCurrentScreen('features')}
                className="px-6 py-3 text-base font-medium text-emerald-800 bg-white hover:bg-emerald-50 border border-emerald-300 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-2"
              >
                <span>Explore features</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>

            {/* Value Highlights from CMS */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 sm:gap-6 pt-8 border-t border-neutral-200">
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {platformConfig.stat1Value}
                </p>
                <p className="text-xs text-neutral-500 mt-1">{platformConfig.stat1Label}</p>
              </div>
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {platformConfig.stat2Value}
                </p>
                <p className="text-xs text-neutral-500 mt-1">{platformConfig.stat2Label}</p>
              </div>
              <div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {platformConfig.stat3Value}
                </p>
                <p className="text-xs text-neutral-500 mt-1">{platformConfig.stat3Label}</p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5">
            <figure>
              <img
                src={heroImage}
                alt="Restaurant dining room"
                className="h-80 w-full rounded-xl object-cover restaurant-hero-image"
                referrerPolicy="no-referrer"
                loading="eager"
                fetchPriority="high"
                decoding="async"
              />
              <figcaption className="mt-3 flex items-start gap-3 border-t border-neutral-300 pt-3">
                <span className="font-mono text-xs tabular-nums text-neutral-500">01</span>
                <span className="max-w-sm text-sm leading-6 text-neutral-600">A service-floor view of the environment RestaurantOS is built to support.</span>
              </figcaption>
            </figure>
          </div>
        </div>
      </section>

      {/* Core Architectural Pillars */}
      <section className="bg-white py-20 border-y border-neutral-200">
        <div className="max-w-7xl mx-auto px-6">
          <div className="text-center max-w-2xl mx-auto mb-16 space-y-3">
            <h2 className="text-3xl font-bold tracking-tight text-neutral-900">
              Everything your floor and kitchen need.
            </h2>
            <p className="text-neutral-600 text-sm leading-relaxed">
              Orders, payments and tickets move through one system. Counter, kitchen staff and owners
              can follow the same order status without re-entering the ticket.
            </p>
          </div>

          <div className="mx-auto max-w-5xl divide-y divide-neutral-200 border-y border-neutral-200">
            {[
              { icon: Monitor, title: 'Point of sale', text: 'Choose dishes, review the server-calculated total, then send the confirmed order to the kitchen.', action: 'Set up the POS' },
              { icon: CookingPot, title: 'Kitchen display', text: 'Keep new, preparing and ready tickets visible with elapsed time for service prioritization.', action: 'Configure the kitchen' },
              { icon: QrCode, title: 'Guest QR menu', text: 'Give each table a branded menu with available dishes, photos, current prices and eligible coupons.', action: 'Build a QR menu' },
            ].map((workflow, index) => (
              <article key={workflow.title} className="grid grid-cols-[2.25rem_minmax(0,1fr)] gap-x-3 py-5 sm:grid-cols-[3rem_minmax(0,1fr)_auto] sm:gap-x-5 sm:py-6">
                <span aria-hidden="true" className="pt-0.5 font-mono text-xs tabular-nums text-neutral-500">{String(index + 1).padStart(2, '0')}</span>
                <div className="min-w-0">
                  <h3 className="flex items-center gap-2.5 text-base font-semibold text-neutral-900"><workflow.icon aria-hidden="true" className="h-4 w-4 shrink-0 text-emerald-800" />{workflow.title}</h3>
                  <p className="mt-2 max-w-2xl text-sm leading-6 text-neutral-600">{workflow.text}</p>
                </div>
                <button type="button" onClick={() => setCurrentScreen('auth')} className="col-start-2 mt-3 min-h-10 justify-self-start text-sm font-semibold text-emerald-900 underline decoration-emerald-700/40 underline-offset-4 hover:text-emerald-950 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-800 sm:col-start-3 sm:row-start-1 sm:mt-0 sm:self-center sm:whitespace-nowrap">{workflow.action}</button>
              </article>
            ))}
          </div>
        </div>
      </section>

            {/* Free & Open Source */}
      <section className="max-w-7xl mx-auto px-6 py-20">
        <div className="flex flex-col md:flex-row md:items-end justify-between gap-6 mb-10">
          <div>
            <h2 className="text-3xl font-bold tracking-tight text-neutral-900">Free. Free. Free.</h2>
            <p className="text-neutral-600 text-sm mt-2 max-w-2xl">RestaurantOS is open source and free to use. Create an account, set up your restaurant, and use the full workspace — no paid plan, no checkout, no subscription.</p>
          </div>
          <button
            onClick={() => setCurrentScreen(user ? 'overview' : 'auth')}
            className="min-h-10 inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-5 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 cursor-pointer"
          >
            <span>{user ? 'Open dashboard' : 'Create free account'}</span>
            <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        <div className="grid gap-4 sm:grid-cols-3">
          {[
            { title: 'Free to use', text: 'All core features available without a paid plan.' },
            { title: 'Free to self-host', text: 'Run it on your own server/PC. Your data stays with you.' },
            { title: 'Free to modify', text: 'Open-source codebase — inspect, customize, and extend it.' },
          ].map((item) => (
            <article key={item.title} className="rounded-xl border border-neutral-200 bg-white p-5">
              <p className="text-base font-semibold text-neutral-900">{item.title}</p>
              <p className="mt-2 text-sm leading-6 text-neutral-600">{item.text}</p>
            </article>
          ))}
        </div>
      </section>
    </div>
    {/* Reviews marquee */}
    <section className="max-w-7xl mx-auto px-6 py-12">
      <h2 className="text-2xl font-bold tracking-tight text-neutral-900 mb-6">What restaurant owners say</h2>
      <div className="overflow-hidden">
        <style>{`@keyframes marquee { 0% { transform: translateX(0); } 100% { transform: translateX(-50%); } } .marquee-track { display: flex; gap: 1rem; animation: marquee 40s linear infinite; width: max-content; }`}</style>
        <div className="marquee-track">
          {[...allReviews, ...allReviews].map((r, i) => (
            <article key={r.id + '-' + i} aria-hidden={i >= allReviews.length ? 'true' : undefined} className="w-80 shrink-0 rounded-2xl border border-neutral-200 bg-white p-5 shadow-sm">
              <div className="flex gap-0.5 mb-2">
                {[1,2,3,4,5].map((st) => <Star key={st} className={`h-4 w-4 ${st <= r.rating ? 'fill-amber-400 text-amber-500' : 'text-neutral-300'}`} />)}
              </div>
              <p className="text-sm text-neutral-700 leading-relaxed line-clamp-4">{r.comment || 'Great experience!'}</p>
              <p className="mt-3 text-xs font-semibold text-neutral-900">{r.name}</p>
              <p className="text-[10px] text-neutral-500">{new Date(r.createdAt).toLocaleDateString()}</p>
            </article>
          ))}
        </div>
      </div>

      {/* Submit a review */}
      <div className="mt-8 rounded-2xl border border-neutral-200 bg-white p-6 max-w-2xl">
        <h3 className="text-base font-bold text-neutral-900 mb-1">Share your experience</h3>
        <p className="text-xs text-neutral-500 mb-4">
          Reviews are linked to your RestaurantOS account, so your account name is used automatically.
        </p>

        {!user ? (
          <div className="rounded-xl border border-amber-200 bg-amber-50 p-4">
            <p className="text-sm text-amber-900 font-medium">Create an account to leave a review</p>
            <p className="text-xs text-amber-800 mt-1">
              We only accept reviews from verified account holders. Your account name will be shown with your review.
            </p>
            <button
              type="button"
              onClick={() => { try { window.sessionStorage.setItem('restaurantos_auth_mode', 'signup'); } catch {} setCurrentScreen('auth'); }}
              className="mt-3 inline-flex items-center gap-2 rounded-lg bg-emerald-800 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-900 transition-colors cursor-pointer"
            >
              <LogIn className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Create account / Sign in</span>
            </button>
          </div>
        ) : (
          <form onSubmit={handleReviewSubmit} className="space-y-3">
            <div>
              <label htmlFor="review-name" className="block text-xs font-medium text-neutral-700 mb-1">Name (from your account)</label>
              <input
                id="review-name"
                type="text"
                value={reviewName}
                readOnly
                aria-readonly="true"
                className="w-full px-3 py-2 border border-neutral-200 bg-neutral-50 rounded-lg text-sm text-neutral-700"
                placeholder="Account name"
              />
            </div>
            <div>
              <label className="block text-xs font-medium text-neutral-700 mb-1">Rating</label>
              <div className="flex items-center gap-1">
                {[1, 2, 3, 4, 5].map((st) => (
                  <button
                    type="button"
                    key={st}
                    onClick={() => setReviewRating(st)}
                    aria-label={st + ' star'}
                    aria-pressed={st <= reviewRating}
                    className="p-1 cursor-pointer"
                  >
                    <Star className={'h-6 w-6 ' + (st <= reviewRating ? 'fill-amber-400 text-amber-500' : 'text-neutral-300')} />
                  </button>
                ))}
                <span className="ml-2 text-xs text-neutral-600">{reviewRating}/5</span>
              </div>
            </div>
            <div>
              <label htmlFor="review-comment" className="block text-xs font-medium text-neutral-700 mb-1">Your review (optional)</label>
              <textarea
                id="review-comment"
                value={reviewComment}
                onChange={(e) => setReviewComment(e.target.value)}
                maxLength={500}
                rows={3}
                placeholder="Tell other restaurant owners what worked for you"
                className="w-full px-3 py-2 border border-neutral-300 rounded-lg text-sm"
              />
              <p className="mt-1 text-[10px] text-neutral-500">{reviewComment.length}/500</p>
            </div>
            <button
              disabled={reviewBusy}
              className="px-5 py-2.5 bg-emerald-800 text-white text-sm font-semibold rounded-lg disabled:opacity-50 cursor-pointer"
            >
              {reviewBusy ? 'Sending...' : myReview ? 'Update my review' : 'Submit review'}
            </button>
            {myReview && (
              <p className="text-[11px] text-neutral-500">
                You already reviewed us — saving again updates that review instead of adding a new one.
              </p>
            )}
            {reviewStatus && (
              <p className={'text-xs ' + (reviewStatus.toLowerCase().includes('thanks') ? 'text-emerald-800' : 'text-rose-700')}>
                {reviewStatus}
              </p>
            )}
          </form>
        )}
      </div>
    </section>

    {/* Contact us */}
    <section className="max-w-7xl mx-auto px-6 py-16">
      <div className="rounded-3xl border border-neutral-200 bg-gradient-to-br from-white to-emerald-50/40 p-8 sm:p-10 shadow-sm">
        <div className="grid grid-cols-1 lg:grid-cols-5 gap-10">
          {/* Left: info */}
          <div className="lg:col-span-2 space-y-6">
            <div>
              <span className="inline-flex items-center gap-2 rounded-full bg-emerald-100 text-emerald-900 px-3 py-1 text-xs font-semibold">
                <MessageSquare className="h-3.5 w-3.5" /> We're here to help
              </span>
              <h2 className="mt-4 text-3xl font-bold tracking-tight text-neutral-900">Contact us</h2>
              <p className="mt-2 text-sm text-neutral-600 leading-relaxed">
                Have a question about setup, features, or self-hosting? Send us a message and we’ll get back to you.
              </p>
            </div>
            <div className="space-y-4">
              <div className="flex items-start gap-3">
                <div className="shrink-0 rounded-lg bg-white border border-neutral-200 p-2 text-emerald-800"><Mail className="h-4 w-4" /></div>
                <div>
                  <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Email</p>
                  <p className="text-sm font-medium text-neutral-900">{platformConfig.supportEmail || 'support@restaurantos.app'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="shrink-0 rounded-lg bg-white border border-neutral-200 p-2 text-emerald-800"><Phone className="h-4 w-4" /></div>
                <div>
                  <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Phone</p>
                  <p className="text-sm font-medium text-neutral-900">{platformConfig.supportPhone || '+91 90000 00000'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="shrink-0 rounded-lg bg-white border border-neutral-200 p-2 text-emerald-800"><Clock className="h-4 w-4" /></div>
                <div>
                  <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Hours</p>
                  <p className="text-sm font-medium text-neutral-900">{platformConfig.supportHours || 'Mon–Sat, 9:30 AM – 6:30 PM IST'}</p>
                </div>
              </div>
              <div className="flex items-start gap-3">
                <div className="shrink-0 rounded-lg bg-white border border-neutral-200 p-2 text-emerald-800"><MapPin className="h-4 w-4" /></div>
                <div>
                  <p className="text-xs font-semibold text-neutral-500 uppercase tracking-wide">Office</p>
                  <p className="text-sm font-medium text-neutral-900">{platformConfig.supportOffice || 'Ambikapur, Chhattisgarh, India'}</p>
                </div>
              </div>
            </div>
          </div>

          {/* Right: form */}
          <div className="lg:col-span-3">
            <form onSubmit={handleContactSubmit} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contact-name" className="block text-xs font-medium text-neutral-700 mb-1">Your name <span className="text-rose-600">*</span></label>
                  <input
                    id="contact-name"
                    type="text"
                    required
                    value={contactName}
                    onChange={(e) => setContactName(e.target.value)}
                    maxLength={120}
                    placeholder="Your name"
                    className="w-full px-3.5 py-2.5 border border-neutral-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="contact-phone" className="block text-xs font-medium text-neutral-700 mb-1">Phone <span className="text-rose-600">*</span></label>
                  <input
                    id="contact-phone"
                    type="tel"
                    required
                    value={contactPhone}
                    onChange={(e) => setContactPhone(e.target.value)}
                    maxLength={40}
                    placeholder="+91 98765 43210"
                    className="w-full px-3.5 py-2.5 border border-neutral-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
                  />
                </div>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="contact-email" className="block text-xs font-medium text-neutral-700 mb-1">Email <span className="text-rose-600">*</span></label>
                  <input
                    id="contact-email"
                    type="email"
                    required
                    value={contactEmail}
                    onChange={(e) => setContactEmail(e.target.value)}
                    maxLength={200}
                    placeholder="you@restaurant.com"
                    className="w-full px-3.5 py-2.5 border border-neutral-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
                  />
                </div>
                <div>
                  <label htmlFor="contact-subject" className="block text-xs font-medium text-neutral-700 mb-1">Subject</label>
                  <select
                    id="contact-subject"
                    value={contactSubject}
                    onChange={(e) => setContactSubject(e.target.value)}
                    className="w-full px-3.5 py-2.5 border border-neutral-300 rounded-xl text-sm bg-white focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
                  >
                    <option>General enquiry</option>
                    <option>Setup & self-hosting</option>
                    <option>Setup help</option>
                    <option>Billing & invoices</option>
                    <option>Data & privacy</option>
                    <option>Other</option>
                  </select>
                </div>
              </div>
              <div>
                <label htmlFor="contact-message" className="block text-xs font-medium text-neutral-700 mb-1">Message <span className="text-rose-600">*</span></label>
                <textarea
                  id="contact-message"
                  required
                  value={contactMessage}
                  onChange={(e) => setContactMessage(e.target.value)}
                  maxLength={2000}
                  rows={4}
                  placeholder="How can we help?"
                  className="w-full px-3.5 py-2.5 border border-neutral-300 rounded-xl text-sm focus:outline-none focus:ring-2 focus:ring-emerald-700/30 focus:border-emerald-700"
                />
                <p className="mt-1 text-[10px] text-neutral-500 text-right">{contactMessage.length}/2000</p>
              </div>
              <div className="flex flex-wrap items-center gap-3">
                <button
                  type="submit"
                  disabled={contactBusy}
                  className="inline-flex items-center gap-2 px-6 py-3 bg-emerald-800 text-white text-sm font-semibold rounded-xl shadow-sm hover:bg-emerald-900 disabled:opacity-50 cursor-pointer transition-colors"
                >
                  <Send className="h-4 w-4" />
                  {contactBusy ? 'Sending...' : 'Send message'}
                </button>
                {contactStatus && (
                  <p className={'text-sm ' + (contactStatus.toLowerCase().includes('thanks') ? 'text-emerald-800 font-medium' : 'text-rose-700')}>
                    {contactStatus}
                  </p>
                )}
              </div>
            </form>
          </div>
        </div>
      </div>
    </section>

    {cookieConsent === null && <CookieConsentBanner onGrant={cookieGranted} onDecline={cookieDeclined} />}
    </>
  );
}
