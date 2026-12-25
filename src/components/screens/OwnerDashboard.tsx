/**
 * Screen 6: Restaurant Owner Command Center & Operations
 * Features:
 * 1. Overview & Live Service Stream
 * 2. Visual Analytics & Charts (Real data, zero fake orders)
 * 3. Menu Catalog with Dish Photo Upload / Preset Selection & Full Editing
 * 4. Customer Page & Branding Live Customizer (Banner, Logo, Wi-Fi, Story, Announcements)
 * 5. Inventory & Recipe Depletion
 * 6. Staff & RBAC
 * 7. Statutory Sales & GST Tax BI
 */

import React, { useState, useEffect, useMemo } from 'react';
import { useStore } from '../../lib/store';
import { formatMinorCurrency } from '../../lib/design-tokens';
import { DietaryType, Role, MenuItem, StaffMember } from '../../types';
import { ImageUploadPicker } from '../common/ImageUploadPicker';
import { OptionGroupBuilder, type OptionGroupDraft } from '../common/OptionGroupBuilder';
import { AnalyticsCharts } from '../common/AnalyticsCharts';
import { PhraseConfirmModal } from '../common/PhraseConfirmModal';
import { DishImage } from '../common/DishImage';
import { OrdersWorkspace } from './OrdersWorkspace';
import { api } from '../../lib/api';
import {
  TrendingUp,
  Users,
  ArrowRight,
  CookingPot,
  Monitor,
  AlertCircle,
  UtensilsCrossed,
  Boxes,
  UserCheck,
  FileSpreadsheet,
  Plus,
  AlertTriangle,
  Check,
  Download,
  Palette,
  ReceiptText,
  Image as ImageIcon,
  Edit2,
  Trash2,
  Megaphone,
  Sparkles,
  Eye,
  CheckCircle2,
  TicketPercent,
  QrCode,
  Mail,
  X,
  Store,
  Search,
} from 'lucide-react';
import { QRCodeImage } from '../common/QRCode';
import type { GuestMessageDto } from '../../lib/api';

/**
 * Draft variant groups (from OptionGroupBuilder) → server optionGroups:
 * empty option names are dropped and prices stay in paise (minor units).
 * A dish with no saved groups keeps its original simple add-to-cart behaviour.
 */
const toOptionGroups = (drafts: OptionGroupDraft[]) =>
  drafts
    .map((group) => ({
      name: group.name.trim() || 'Options',
      required: group.required,
      choices: group.choices
        .map((choice) => ({ name: choice.name.trim(), priceMinor: Math.round(choice.priceMinor) }))
        .filter((choice) => choice.name),
    }))
    .filter((group) => group.choices.length > 0);

export function OwnerDashboard() {
  const {
    activeTenant,
    activeRole,
    orders,
    tables,
    categories,
    menuItems,
    inventory,
    inventoryLoading,
    inventoryError,
    staff,
    staffLoading,
    staffError,
    plans,
    subscription,
    setCurrentScreen,
    toggleItemAvailability,
    addMenuItem,
    updateMenuItem,
    deleteMenuItem,
    updateTenantProfile,
    updateInventoryStock,
    addInventoryItem,
    inviteStaff,
    removeStaff,
  } = useStore();

  const activePlan = plans.find((p) => p.id === (subscription?.planId || 'starter')) || plans[0];
  const inventoryTier = (activePlan?.inventoryTier || 'BASIC') as 'BASIC' | 'ADVANCED' | 'ENTERPRISE';
  const reportsTier = (activePlan?.reportsTier || 'DAILY') as 'DAILY' | 'ADVANCED' | 'CUSTOM_BI';
  const hasAdvancedInventory = inventoryTier === 'ADVANCED' || inventoryTier === 'ENTERPRISE';
  const hasAdvancedReports = reportsTier === 'ADVANCED' || reportsTier === 'CUSTOM_BI';

  const [activeTab, setActiveTab] = useState<
    'OVERVIEW' | 'ANALYTICS' | 'ORDERS' | 'MENU' | 'CUSTOMIZE' | 'INVENTORY' | 'STAFF' | 'REPORTS' | 'GUEST_MESSAGES'
  >('OVERVIEW');

  // Add Item Modal State
  const [addDishModalOpen, setAddDishModalOpen] = useState(false);
  const [addDishSaving, setAddDishSaving] = useState(false);
  const [addDishError, setAddDishError] = useState<string | null>(null);
  const [editDishError, setEditDishError] = useState<string | null>(null);
  const [dishName, setDishName] = useState('');
  const [dishDesc, setDishDesc] = useState('');
  const [dishPrice, setDishPrice] = useState(320); // in Rupees
  const [dishCat, setDishCat] = useState(categories[0]?.id || 'cat_starters');
  const [dishDiet, setDishDiet] = useState<DietaryType>('VEG');
  const [dishImageUrl, setDishImageUrl] = useState('');
  const [dishOptionGroups, setDishOptionGroups] = useState<OptionGroupDraft[]>([]);
  const [dishChefSpecial, setDishChefSpecial] = useState(false);

  // Menu catalog search & dietary filter
  const [menuSearch, setMenuSearch] = useState('');
  const [menuDietFilter, setMenuDietFilter] = useState<'ALL' | 'VEG' | 'NON_VEG'>('ALL');

  const filteredMenuItems = useMemo(() => menuItems.filter((item) => {
    const matchesSearch =
      item.name.toLowerCase().includes(menuSearch.toLowerCase()) ||
      (item.description || '').toLowerCase().includes(menuSearch.toLowerCase());
    const matchesDiet = menuDietFilter === 'ALL' || item.dietaryType === menuDietFilter;
    return matchesSearch && matchesDiet;
  }), [menuItems, menuSearch, menuDietFilter]);

  // Add/Edit Category State
  const [addCategoryModalOpen, setAddCategoryModalOpen] = useState(false);
  const [newCategoryName, setNewCategoryName] = useState('');
  const [addCategoryBusy, setAddCategoryBusy] = useState(false);
  const [addCategoryError, setAddCategoryError] = useState<string | null>(null);
  const [editingCategoryId, setEditingCategoryId] = useState<string | null>(null);
  const [editingCategoryName, setEditingCategoryName] = useState('');
  const [categoryActionBusy, setCategoryActionBusy] = useState<string | null>(null);
  const [categoryActionError, setCategoryActionError] = useState<string | null>(null);
  // In-app confirmation for removing a category (replaces the old window.confirm).
  const [categoryRemoveTarget, setCategoryRemoveTarget] = useState<{ id: string; name: string } | null>(null);

  const confirmRemoveCategory = async () => {
    const target = categoryRemoveTarget;
    if (!target) return;
    setCategoryRemoveTarget(null);
    setCategoryActionBusy(target.id);
    setCategoryActionError(null);
    try {
      await api.deleteMenuCategory(target.id);
      window.location.reload();
    } catch (err: any) {
      setCategoryActionError(err?.message || 'Could not remove category.');
      setCategoryActionBusy(null);
    }
  };

  // Edit Item Modal State
  const [editDishModalOpen, setEditDishModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<MenuItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editDesc, setEditDesc] = useState('');
  const [editPrice, setEditPrice] = useState(320);
  const [editCat, setEditCat] = useState('');
  const [editDiet, setEditDiet] = useState<DietaryType>('VEG');
  const [editImageUrl, setEditImageUrl] = useState('');
  const [editOptionGroups, setEditOptionGroups] = useState<OptionGroupDraft[]>([]);
  const [editChefSpecial, setEditChefSpecial] = useState(false);

  // Customer Page Customizer State
  const [customRestaurantName, setCustomRestaurantName] = useState(activeTenant.name || '');
  const [customAddress, setCustomAddress] = useState(activeTenant.address || '');
  const [customPhone, setCustomPhone] = useState(activeTenant.phone || '');
  const [customContactEmail, setCustomContactEmail] = useState(activeTenant.contactEmail || '');
  const [customTaxGstin, setCustomTaxGstin] = useState(activeTenant.taxGstin || '');
  const [customCurrency, setCustomCurrency] = useState(activeTenant.currency || 'INR');
  const [customThemeStyle, setCustomThemeStyle] = useState(activeTenant.themeStyle || 'rose');
  const [customTagline, setCustomTagline] = useState(
    activeTenant.tagline || ''
  );
  const [customBannerUrl, setCustomBannerUrl] = useState(
    activeTenant.bannerUrl || ''
  );
  const [customLogoUrl, setCustomLogoUrl] = useState(activeTenant.logoUrl || '');
  // kept in sync with the ImageUploadPicker below (file upload + URL + presets)
  const [customBrandColor, setCustomBrandColor] = useState(activeTenant.brandColor || '#065f46');
  const [customAnnouncement, setCustomAnnouncement] = useState(
    activeTenant.announcement || ''
  );
  const [customAnnouncementActive, setCustomAnnouncementActive] = useState(
    activeTenant.announcementActive ?? false
  );
  const [customStory, setCustomStory] = useState(
    activeTenant.story || ''
  );
  const [customOpeningHours, setCustomOpeningHours] = useState(
    activeTenant.openingHours || ''
  );
  const [customWifiSsid, setCustomWifiSsid] = useState(activeTenant.wifiSsid || '');
  const [customWifiPassword, setCustomWifiPassword] = useState(
    activeTenant.wifiPassword || ''
  );
  const [customInstagram, setCustomInstagram] = useState(
    activeTenant.instagram || ''
  );
  const [customGoogleMapsUrl, setCustomGoogleMapsUrl] = useState(
    activeTenant.googleMapsUrl || ''
  );
  const [customZomatoUrl, setCustomZomatoUrl] = useState(
    activeTenant.zomatoUrl || ''
  );
  const [customSwiggyUrl, setCustomSwiggyUrl] = useState(
    activeTenant.swiggyUrl || ''
  );

  // Re-sync the customer-page customizer whenever the active restaurant changes,
  // so switching workspaces never shows the previous restaurant's branding.
  useEffect(() => {
    setCustomRestaurantName(activeTenant.name || '');
    setCustomAddress(activeTenant.address || '');
    setCustomPhone(activeTenant.phone || '');
    setCustomContactEmail(activeTenant.contactEmail || '');
    setCustomTaxGstin(activeTenant.taxGstin || '');
    setCustomCurrency(activeTenant.currency || 'INR');
    setCustomThemeStyle(activeTenant.themeStyle || 'rose');
    setCustomTagline(activeTenant.tagline || '');
    setCustomBannerUrl(activeTenant.bannerUrl || '');
    setCustomLogoUrl(activeTenant.logoUrl || '');
    setCustomBrandColor(activeTenant.brandColor || '#065f46');
    setCustomAnnouncement(activeTenant.announcement || '');
    setCustomAnnouncementActive(activeTenant.announcementActive ?? false);
    setCustomStory(activeTenant.story || '');
    setCustomOpeningHours(activeTenant.openingHours || '');
    setCustomWifiSsid(activeTenant.wifiSsid || '');
    setCustomWifiPassword(activeTenant.wifiPassword || '');
    setCustomInstagram(activeTenant.instagram || '');
    setCustomGoogleMapsUrl(activeTenant.googleMapsUrl || '');
    setCustomZomatoUrl(activeTenant.zomatoUrl || '');
    setCustomSwiggyUrl(activeTenant.swiggyUrl || '');
  }, [activeTenant?.id]);
  const [saveSuccessNotification, setSaveSuccessNotification] = useState(false);

  // Coupon codes (owner-managed promo codes redeemable on guest QR orders & POS)
  const [coupons, setCoupons] = useState<Array<{ code: string; percentOff: number; active: boolean; expiresAt?: string }>>([]);
  const [couponCodeInput, setCouponCodeInput] = useState('');
  const [couponPctInput, setCouponPctInput] = useState(10);
  const [couponMsg, setCouponMsg] = useState<string | null>(null);
  const [couponBusy, setCouponBusy] = useState(false);

  // Invite Staff Modal State (the invite is sent to POST /tenant/staff, never local-only)
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [staffName, setStaffName] = useState('');
  const [staffEmail, setStaffEmail] = useState('');
  const [staffPhone, setStaffPhone] = useState('');
  const [staffRole, setStaffRole] = useState<Role>('CASHIER');
  const [staffPassword, setStaffPassword] = useState('');
  const [inviteBusy, setInviteBusy] = useState(false);
  const [inviteError, setInviteError] = useState<string | null>(null);
  const [staffRowBusy, setStaffRowBusy] = useState<string | null>(null);
  const [dataResetBusy, setDataResetBusy] = useState(false);
  const [dataResetMessage, setDataResetMessage] = useState<string | null>(null);

  // Guest messages inbox  "Contact us"/About-page messages guests submit on the QR menu
  const [guestMessages, setGuestMessages] = useState<GuestMessageDto[]>([]);
  const [guestMessagesLoading, setGuestMessagesLoading] = useState(false);
  const [guestMessagesError, setGuestMessagesError] = useState<string | null>(null);
  const [guestMessageBusyId, setGuestMessageBusyId] = useState<string | null>(null);

  // Inventory: manual stock ledger persisted through /tenant/inventory
  const [showAddIngredient, setShowAddIngredient] = useState(false);
  const [ingName, setIngName] = useState('');
  const [ingCategory, setIngCategory] = useState('');
  const [ingUnit, setIngUnit] = useState('kg');
  const [ingStock, setIngStock] = useState(0);
  const [ingThreshold, setIngThreshold] = useState(0);
  const [ingCost, setIngCost] = useState(0);
  const [ingSupplier, setIngSupplier] = useState('');
  const [ingBusy, setIngBusy] = useState(false);
  const [ingMsg, setIngMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [restockBusy, setRestockBusy] = useState<string | null>(null);

  // Sales CSV export (server-generated, /tenant/reports/sales.csv)
  const [csvBusy, setCsvBusy] = useState(false);
  const [csvError, setCsvError] = useState<string | null>(null);

  // Day-End Closing Report (Z-Report) — the sheet the restaurant closes the day on.
  const [dayEndDate, setDayEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [dayEndSheet, setDayEndSheet] = useState<any>(null);
  const [dayEndLoading, setDayEndLoading] = useState(false);
  const [dayEndBusy, setDayEndBusy] = useState(false);
  const [dayEndMsg, setDayEndMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);
  const [openingCashInput, setOpeningCashInput] = useState('');
  const [countedCashInput, setCountedCashInput] = useState('');
  const [dayEndNotes, setDayEndNotes] = useState('');

  const loadDayEnd = async (date?: string) => {
    const target = date || dayEndDate;
    setDayEndLoading(true);
    setDayEndMsg(null);
    try {
      const sheet = await api.dayEndReport(target);
      setDayEndSheet(sheet?.data ?? sheet ?? null);
      const cash = sheet?.data?.cash || sheet?.cash || null;
      if (cash) {
        setOpeningCashInput(String((cash.openingCashMinor ?? 0) / 100));
        setCountedCashInput(String((cash.countedCashMinor ?? 0) / 100));
        setDayEndNotes(cash.notes || '');
      }
    } catch (error: any) {
      setDayEndMsg({ kind: 'err', text: error?.message || 'Could not load the day-end report.' });
    } finally {
      setDayEndLoading(false);
    }
  };

  const handleCloseDayEnd = async (e: React.FormEvent) => {
    e.preventDefault();
    setDayEndMsg(null);
    const opening = Math.round((parseFloat(openingCashInput) || 0) * 100);
    const counted = Math.round((parseFloat(countedCashInput) || 0) * 100);
    if (opening < 0 || counted < 0) {
      setDayEndMsg({ kind: 'err', text: 'Enter the opening and counted cash in rupees.' });
      return;
    }
    setDayEndBusy(true);
    try {
      const result = await api.closeDayEnd({ date: dayEndDate, openingCashMinor: opening, countedCashMinor: counted, notes: dayEndNotes });
      const sheet = result?.data ?? result ?? null;
      setDayEndSheet(sheet);
      setDayEndMsg({ kind: 'ok', text: `Day closed for ${dayEndDate}. You can re-open and re-count it any time.` });
    } catch (error: any) {
      setDayEndMsg({ kind: 'err', text: error?.message || 'Could not close the day.' });
    } finally {
      setDayEndBusy(false);
    }
  };

  const handleDayEndCsv = async () => {
    setDayEndBusy(true);
    setDayEndMsg(null);
    try {
      const text = await api.dayEndCsv(dayEndDate);
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `day-end-${dayEndDate}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (error: any) {
      setDayEndMsg({ kind: 'err', text: error?.message || 'Day-end CSV export failed.' });
    } finally {
      setDayEndBusy(false);
    }
  };

  // Load the closing sheet the first time the Reports tab is opened.
  useEffect(() => {
    if (activeTab === 'REPORTS' && !dayEndSheet && !dayEndLoading) void loadDayEnd();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab]);

  // Tax settings (rate % + tax ID / GSTIN)  persisted server-side
  const [taxRateInput, setTaxRateInput] = useState(String(activeTenant.taxRatePercent ?? 5));  const [taxGstinInput, setTaxGstinInput] = useState(activeTenant.taxGstin || '');
  const [taxSaving, setTaxSaving] = useState(false);
  const [taxMsg, setTaxMsg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  const handleSaveTaxSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    setTaxMsg(null);
    const rate = parseFloat(taxRateInput);
    if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
      setTaxMsg({ kind: 'err', text: 'Tax rate must be a number between 0 and 100.' });
      return;
    }
    setTaxSaving(true);
    try {
      await api.updateTaxSettings({ taxRatePercent: rate });
      await updateTenantProfile({ taxGstin: taxGstinInput.trim() || null } as any);
      setTaxMsg({ kind: 'ok', text: `Saved  orders now price at ${rate}% tax.` });
    } catch (err: any) {
      setTaxMsg({ kind: 'err', text: err?.message || 'Could not save tax settings.' });
    } finally {
      setTaxSaving(false);
    }
  };

  // Authoritative calculations from real state
  const settledOrders = orders.filter((o) => o.paymentStatus === 'PAID');
  const activeOrders = orders.filter((o) => o.status !== 'COMPLETED' && o.status !== 'CANCELLED');

  const grossSalesMinor = settledOrders.reduce((sum, o) => sum + o.totalMinor, 0);
  const totalTaxMinor = settledOrders.reduce((sum, o) => sum + o.taxMinor, 0);
  const netSalesMinor = grossSalesMinor - totalTaxMinor;
  const occupiedTables = tables.filter((t) => t.status === 'OCCUPIED' || t.status === 'BILL_PRINTED').length;

  const lowStockItems = inventory.filter((i) => i.currentStock <= i.reorderThreshold);

  const handleCreateDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!dishName) return;

    setAddDishSaving(true);
    setAddDishError(null);
    try {
      await addMenuItem({
        categoryId: dishCat,
        name: dishName,
        description: dishDesc || 'Freshly prepared signature preparation with authentic spices.',
        priceMinor: Math.round(dishPrice * 100),
        dietaryType: dishDiet,
        isAvailable: true,
        imageUrl: dishImageUrl || undefined,
        tags: ['Chef Pick'],
        isRecommended: dishChefSpecial,
        optionGroups: toOptionGroups(dishOptionGroups),
      });
      setDishName('');
      setDishDesc('');
      setDishImageUrl('');
      setDishOptionGroups([]);
      setDishChefSpecial(false);
      setAddDishModalOpen(false);
    } catch (e: any) {
      setAddDishError(e?.message || 'Could not add dish');
    } finally {
      setAddDishSaving(false);
    }
  };

  const handleOpenEditDish = (item: MenuItem) => {
    setEditingItem(item);
    setEditName(item.name);
    setEditDesc(item.description);
    setEditPrice(Math.round(item.priceMinor / 100));
    setEditCat(item.categoryId);
    setEditDiet(item.dietaryType);
    setEditImageUrl(item.imageUrl || '');
    setEditChefSpecial(!!item.isRecommended);
    setEditOptionGroups(
      (item.optionGroups || []).map((group) => ({
        name: group.name,
        required: group.required,
        choices: group.choices.map((choice) => ({ name: choice.name, priceMinor: choice.priceMinor })),
      }))
    );
    setEditDishError(null);
    setEditDishModalOpen(true);
  };

  const handleSaveEditDish = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingItem || !editName) return;

    setEditDishError(null);
    try {
      await updateMenuItem(editingItem.id, {
        name: editName,
        description: editDesc,
        priceMinor: Math.round(editPrice * 100),
        categoryId: editCat,
        dietaryType: editDiet,
        imageUrl: editImageUrl || undefined,
        isRecommended: editChefSpecial,
        optionGroups: toOptionGroups(editOptionGroups),
      });
      setEditDishModalOpen(false);
      setEditingItem(null);
    } catch (err: any) {
      setEditDishError(err?.message || 'Could not update dish');
    }
  };

  const handleDeleteDish = (itemId: string, itemName: string) => {
    if (confirm(`Are you sure you want to delete "${itemName}" from the menu catalog?`)) {
      deleteMenuItem(itemId);
    }
  };

  const handleSaveCustomerPageConfig = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateTenantProfile({
        name: customRestaurantName,
        address: customAddress,
        phone: customPhone,
        contactEmail: customContactEmail,
        taxGstin: customTaxGstin || undefined,
        currency: customCurrency,
        themeStyle: customThemeStyle,
        tagline: customTagline,
        bannerUrl: customBannerUrl,
        logoUrl: customLogoUrl,
        brandColor: customBrandColor,
        announcement: customAnnouncement,
        announcementActive: customAnnouncementActive,
        story: customStory,
        openingHours: customOpeningHours,
        wifiSsid: customWifiSsid,
        wifiPassword: customWifiPassword,
        instagram: customInstagram,
        googleMapsUrl: customGoogleMapsUrl,
        zomatoUrl: customZomatoUrl,
        swiggyUrl: customSwiggyUrl,
      });
      setSaveSuccessNotification(true);
      setTimeout(() => setSaveSuccessNotification(false), 3500);
    } catch (err: any) {
      console.error('Could not save storefront settings', err?.message);
    }
  };

  // --- Coupon management handlers ---
  const loadCoupons = React.useCallback(async () => {
    try {
      const list = await api.listCoupons();
      setCoupons(Array.isArray(list) ? list : []);
    } catch {
      /* owner may not have any yet */
    }
  }, []);

  React.useEffect(() => {
    loadCoupons();
  }, [loadCoupons]);

  // --- Guest messages inbox ---
  const loadGuestMessages = React.useCallback(async () => {
    setGuestMessagesLoading(true);
    setGuestMessagesError(null);
    try {
      const res = await api.listGuestMessages();
      const list = Array.isArray((res as any)?.data) ? (res as any).data : (Array.isArray(res) ? res : []);
      setGuestMessages(list);
    } catch (err: any) {
      setGuestMessagesError(err?.message || 'Could not load guest messages.');
    } finally {
      setGuestMessagesLoading(false);
    }
  }, []);

  React.useEffect(() => {
    void loadGuestMessages();
  }, [loadGuestMessages]);

  const handleGuestMessageStatus = async (id: string, status: 'open' | 'done') => {
    setGuestMessageBusyId(id);
    try {
      await api.setGuestMessageStatus(id, status);
      setGuestMessages((list) => list.map((m) => (m.id === id ? { ...m, status } : m)));
    } catch (err: any) {
      setGuestMessagesError(err?.message || 'Could not update the message.');
    } finally {
      setGuestMessageBusyId(null);
    }
  };

  // Guest messages inbox card  rendered standalone (tab 9) and inside CUSTOMIZE.
  const guestMessagesCard = (
    <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-3" data-testid="guest-messages-inbox">
      <div className="flex items-center justify-between border-b border-neutral-200/60 pb-2">
        <div className="flex items-center gap-2">
          <Mail className="w-4 h-4 text-emerald-800" />
          <h4 className="font-bold text-neutral-900 text-sm">Guest Messages</h4>
          {guestMessages.length > 0 && (
            <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
              {guestMessages.filter((m) => (m.status || 'open') === 'open').length} open / {guestMessages.length}
            </span>
          )}
        </div>
        <button
          type="button"
          onClick={() => void loadGuestMessages()}
          className="text-[11px] font-semibold text-neutral-600 hover:text-neutral-900 underline underline-offset-2 cursor-pointer"
        >
          Refresh
        </button>
      </div>
      <p className="text-[11px] text-neutral-500">
        Messages guests send through Contact restaurant in the ? menu on your QR page (name, phone, e-mail and question). Reply using their contact details.
      </p>
      {guestMessagesError && <p className="rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] font-semibold text-red-700">{guestMessagesError}</p>}
      {guestMessagesLoading && <p className="text-[11px] text-neutral-500">Loading</p>}
      {!guestMessagesLoading && guestMessages.length === 0 && !guestMessagesError && (
        <p className="rounded-lg border border-neutral-200 bg-white p-4 text-[11px] text-neutral-500">
          No guest messages yet. When a guest fills the Contact restaurant form on your QR menu, the message shows up here.
        </p>
      )}
      {guestMessages.length > 0 && (
        <ul className="space-y-2">
          {guestMessages.map((m) => {
            const open = (m.status || 'open') === 'open';
            return (
              <li key={m.id} className={`rounded-lg border bg-white p-3.5 ${open ? 'border-emerald-200' : 'border-neutral-200 opacity-75'}`}>
                <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                      <span className="font-bold text-neutral-900 text-[12px]">{m.guestName || 'Guest'}</span>
                      {open ? (
                        <span className="text-[10px] font-mono font-bold text-emerald-800 bg-emerald-50 px-1.5 py-0.5 rounded border border-emerald-200">NEW</span>
                      ) : (
                        <span className="text-[10px] font-mono text-neutral-500 bg-neutral-100 px-1.5 py-0.5 rounded border border-neutral-200">Done</span>
                      )}
                      {m.kind === 'DATA' && <span className="text-[10px] font-mono text-amber-800 bg-amber-50 px-1.5 py-0.5 rounded border border-amber-200">Data request</span>}
                      <span className="text-[10px] font-mono text-neutral-400">{new Date(m.createdAt).toLocaleString()}</span>
                    </div>
                    <p className="mt-1.5 text-[12px] leading-5 text-neutral-700 whitespace-pre-wrap">{m.message}</p>
                    <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-neutral-600">
                      {m.guestPhone && <span className="font-mono">?? {m.guestPhone}</span>}
                      {m.guestEmail && <span className="font-mono break-all">? {m.guestEmail}</span>}
                    </div>
                  </div>
                  <div className="shrink-0 flex gap-2">
                    {m.guestPhone && (
                      <a href={`tel:${m.guestPhone.replace(/[^\d+]/g, '')}`} className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-100">Call</a>
                    )}
                    {m.guestEmail && (
                      <a href={`mailto:${m.guestEmail}`} className="rounded-lg border border-neutral-200 px-2.5 py-1.5 text-[11px] font-semibold text-neutral-700 hover:bg-neutral-100">Reply</a>
                    )}
                    <button
                      type="button"
                      disabled={guestMessageBusyId === m.id}
                      onClick={() => void handleGuestMessageStatus(m.id, open ? 'done' : 'open')}
                      className="rounded-lg border border-neutral-300 bg-neutral-900 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-neutral-700 disabled:opacity-50 cursor-pointer"
                    >
                      {open ? 'Mark done' : 'Reopen'}
                    </button>
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );

  const handleCreateCoupon = async (e: React.FormEvent) => {
    e.preventDefault();
    const code = couponCodeInput.trim().toUpperCase();
    if (!code) return;
    setCouponBusy(true);
    setCouponMsg(null);
    try {
      await api.createCoupon({ code, percentOff: couponPctInput });
      setCouponMsg(`Coupon ${code} created.`);
      setCouponCodeInput('');
      await loadCoupons();
    } catch (err: any) {
      setCouponMsg(err?.message || 'Could not create coupon.');
    } finally {
      setCouponBusy(false);
      setTimeout(() => setCouponMsg(null), 3500);
    }
  };

  const handleDeleteCoupon = async (code: string) => {
    if (!confirm(`Delete coupon ${code}? Guests will no longer be able to redeem it.`)) return;
    try {
      await api.deleteCoupon(code);
      await loadCoupons();
    } catch (err: any) {
      setCouponMsg(err?.message || 'Could not delete coupon.');
    }
  };

  const handleInviteStaff = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!staffName || !staffEmail || inviteBusy) return;
    setInviteBusy(true);
    setInviteError(null);
    const res = await inviteStaff(
      staffName,
      staffEmail,
      staffPhone,
      staffRole,
      staffPassword.trim() || undefined
    );
    setInviteBusy(false);
    if (!res.ok) {
      // Keep the modal open so the owner can correct what the server rejected.
      setInviteError(res.error);
      return;
    }
    setStaffName('');
    setStaffEmail('');
    setStaffPhone('');
    setStaffPassword('');
    setInviteModalOpen(false);
  };

  /** Owner-only: DELETE /tenant/staff/:membershipId  revokes workspace access server-side. */
  const handleRemoveStaff = async (member: StaffMember) => {
    if (
      !confirm(
        `Remove ${member.fullName} (${member.email}) from this restaurant? Their workspace access ends immediately.`
      )
    )
      return;
    setStaffRowBusy(member.id);
    const res = await removeStaff(member.id);
    setStaffRowBusy(null);
    if (!res.ok) console.error('removeStaff failed', res.error);
  };

  /** Manual stock adjustment (+10 units) persisted through PATCH /tenant/inventory/:id. */
  const handleRestock = async (inv: { id: string; currentStock: number; unit: string }) => {
    if (restockBusy) return;
    setRestockBusy(inv.id);
    await updateInventoryStock(inv.id, Math.round((inv.currentStock + 10) * 1000) / 1000);
    setRestockBusy(null);
  };

  const handleAddIngredient = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ingName.trim() || ingBusy) return;
    setIngBusy(true);
    setIngMsg(null);
    const res = await addInventoryItem({
      name: ingName.trim(),
      category: ingCategory.trim() || undefined,
      unit: ingUnit.trim() || 'kg',
      currentStock: Math.max(ingStock, 0),
      reorderThreshold: Math.max(ingThreshold, 0),
      costPerUnitMinor: Math.round(Math.max(ingCost, 0) * 100),
      supplierName: ingSupplier.trim() || undefined,
    });
    setIngBusy(false);
    if (!res.ok) {
      setIngMsg({ kind: 'err', text: res.error });
      return;
    }
    setIngMsg({ kind: 'ok', text: `${ingName.trim()} added to the stock ledger.` });
    setIngName('');
    setIngCategory('');
    setIngSupplier('');
    setIngStock(0);
    setIngThreshold(0);
    setIngCost(0);
    setShowAddIngredient(false);
    setTimeout(() => setIngMsg(null), 3500);
  };

  /** Server-generated sales audit CSV  downloaded as a file, errors shown inline. */
  const handleExportSalesCsv = async () => {
    if (csvBusy) return;
    if (!hasAdvancedReports) {
      setCsvError('CSV export requires an Advanced or higher plan. Upgrade to unlock this feature.');
      return;
    }
    setCsvBusy(true);
    setCsvError(null);
    try {
      const text = await api.reportsCsv();
      const blob = new Blob([text], { type: 'text/csv;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `sales-audit-${activeTenant.slug}-${new Date().toISOString().slice(0, 10)}.csv`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 4000);
    } catch (err: any) {
      setCsvError(err?.message || 'CSV export failed. Please try again.');
    } finally {
      setCsvBusy(false);
    }
  };

  // Typed-phrase destructive confirm  in-app dialog instead of window.prompt.
  const [clearModalOpen, setClearModalOpen] = useState(false);
  const [phraseBusy, setPhraseBusy] = useState(false);

  // Selective data deletion state
  const [clearSelection, setClearSelection] = useState<Record<string, boolean>>({
    orders: true,
    menuItems: true,
    categories: false,
    outlets: false,
    tables: false,
    reviews: false,
    guestMessages: false,
    staff: false,
  });

  const toggleClearType = (type: string) => {
    setClearSelection((prev) => ({ ...prev, [type]: !prev[type] }));
  };

  const clearTypesSelected = () => Object.values(clearSelection).some((v) => v);

  const clearTypesList = () =>
    Object.entries(clearSelection)
      .filter(([, v]) => v)
      .map(([k]) => k);

  const handleClearStoreData = () => {
    setClearSelection({ orders: true, menuItems: true, categories: false, outlets: false, tables: false, reviews: false, guestMessages: false, staff: false });
    setClearModalOpen(true);
  };

  return (
    <div className="min-h-screen bg-canvas py-8 px-6 text-neutral-900">
      {clearModalOpen && (
      <PhraseConfirmModal
        config={{
          title: `Clear operational data  ${activeTenant.name}`,
          description:
            'Select what to delete. Billing, subscription, tenant profile and staff login identities are always preserved. A backup is created first.',
          phrase: `CLEAR ${activeTenant.slug}`,
          confirmLabel: 'Clear selected data',
          extra: (
            <div className="mt-4 space-y-3">
              <div className="border rounded-lg p-3 bg-neutral-50">
                <div className="text-xs font-semibold text-neutral-900 mb-2">Select data to delete</div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {[
                    { key: 'orders', label: 'Orders', desc: 'All placed orders' },
                    { key: 'menuItems', label: 'Menu items', desc: 'Dishes and prices' },
                    { key: 'categories', label: 'Categories', desc: 'Menu categories' },
                    { key: 'outlets', label: 'Outlets', desc: 'Physical locations' },
                    { key: 'tables', label: 'Tables', desc: 'Floor tables' },
                    { key: 'reviews', label: 'Reviews', desc: 'Customer reviews' },
                    { key: 'guestMessages', label: 'Guest messages', desc: 'Contact inquiries' },
                    { key: 'staff', label: 'Staff', desc: 'Staff memberships' },
                  ].map((item) => (
                    <label
                      key={item.key}
                      className="flex items-start gap-2 p-2 rounded border border-neutral-200 hover:bg-emerald-50 cursor-pointer transition"
                    >
                      <input
                        type="checkbox"
                        checked={clearSelection[item.key] === true}
                        onClick={(e) => { e.preventDefault(); toggleClearType(item.key); }}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-emerald-700"
                      />
                      <div>
                        <div className="text-sm font-semibold text-neutral-900">{item.label}</div>
                        <div className="text-[10px] text-neutral-500">{item.desc}</div>
                      </div>
                    </label>
                  ))}
                </div>
                {clearTypesSelected() ? (
                  <p className="text-[10px] text-emerald-700 mt-1 flex items-center gap-1">
                    <CheckCircle2 className="w-3 h-3" /> {clearTypesList().length} item(s) selected
                  </p>
                ) : (
                  <p className="text-[10px] text-rose-600 mt-1 flex items-center gap-1">
                    <AlertTriangle className="w-3 h-3" /> Select at least one item
                  </p>
                )}
              </div>
            </div>
          ),
          run: async (entered) => {
            setDataResetBusy(true); setDataResetMessage(null);
            try {
              const result = await api.clearCurrentRestaurantOperationalData(entered, clearTypesList());
              setDataResetMessage(`Selected data cleared. Backup: ${result.backupFile}. Reload the dashboard to refresh the local view.`);
            } catch (error: any) { setDataResetMessage(error?.message || 'Could not clear data.'); }
            finally { setDataResetBusy(false); }
          },
        }}
        busy={phraseBusy}
        onCancel={() => { if (!phraseBusy) setClearModalOpen(false); }}
        onConfirm={async (config, phrase) => {
          setPhraseBusy(true);
          try { await config.run(phrase); } finally { setPhraseBusy(false); setClearModalOpen(false); }
        }}
      />
      )}
      <div className="max-w-7xl mx-auto space-y-8">
        {/* Header Block with Tenant Identity */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-4 border-b border-neutral-200">
          <div>
            <div className="flex items-center gap-2 text-xs text-neutral-500 mb-1">
              <span>Tenant Scope</span>
              <span aria-hidden="true"></span>
              <span className="font-mono">{activeTenant.id}</span>
              <span aria-hidden="true"></span>
              <span className="text-emerald-800 font-medium font-mono">/m/{activeTenant.slug}</span>
            </div>
            <h1 className="text-2xl font-bold tracking-tight text-neutral-900 flex items-center gap-2">
              <span>{activeTenant.name}{' '}</span>
              <span className="text-xs font-mono font-bold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded border border-emerald-200">
                ACTIVE RESTAURANT
              </span>
            </h1>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <button
              onClick={() => setCurrentScreen('customer_qr')}
              className="px-3.5 py-2 text-xs font-semibold text-neutral-700 bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Eye className="w-3.5 h-3.5 text-neutral-500" />
              <span>Customer QR Menu</span>
            </button>
            <button
              onClick={() => setCurrentScreen('pos')}
              className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
            >
              <Monitor className="w-3.5 h-3.5" />
              <span>Open POS Terminal</span>
            </button>
            <button
              onClick={() => setCurrentScreen('kds')}
              className="px-3.5 py-2 text-xs font-semibold text-neutral-800 bg-white hover:bg-neutral-50 border border-neutral-300 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer"
            >
              <CookingPot className="w-3.5 h-3.5" />
              <span>Kitchen Display</span>
            </button>
          </div>
        </div>

        <section className="rounded-xl border border-amber-200 bg-amber-50/70 p-5">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div><h2 className="text-sm font-bold text-amber-950">Restaurant data management</h2><p className="mt-1 max-w-3xl text-xs leading-5 text-amber-900">Owner-only reset for this restaurant's operational data. This cannot delete other restaurants or platform data. Billing history is retained and a backup is created before changes.</p></div>
            <button disabled={dataResetBusy} onClick={() => void handleClearStoreData()} className="shrink-0 rounded-lg border border-amber-300 bg-white px-4 py-2 text-xs font-bold text-amber-900 disabled:opacity-50">{dataResetBusy ? 'Working' : 'Clear this restaurants operational data'}</button>
          </div>
          {dataResetMessage && <p role="status" className="mt-3 rounded-lg border border-amber-200 bg-white p-3 text-xs text-neutral-700">{dataResetMessage}</p>}
        </section>

        {/* Operational Navigation Tabs */}
        <div className="flex items-center gap-2 border-b border-neutral-200 pb-2 text-xs font-semibold overflow-x-auto no-scrollbar">
          {[
            { id: 'OVERVIEW', label: '1. Service Overview', icon: <TrendingUp className="w-3.5 h-3.5" /> },
            { id: 'ANALYTICS', label: '2. Visual Analytics & BI', icon: <TrendingUp className="w-3.5 h-3.5 text-emerald-700" /> },
            { id: 'ORDERS', label: '3. Orders, Search & Refunds', icon: <ReceiptText className="w-3.5 h-3.5 text-emerald-700" /> },
            { id: 'MENU', label: `4. Menu Catalog (${menuItems.length})`, icon: <UtensilsCrossed className="w-3.5 h-3.5" /> },
            { id: 'CUSTOMIZE', label: '5. Customer Page & Branding', icon: <Palette className="w-3.5 h-3.5 text-purple-700" /> },
            { id: 'INVENTORY', label: `6. Inventory (${inventoryLoading ? '' : inventory.length})`, icon: <Boxes className="w-3.5 h-3.5" /> },
            { id: 'STAFF', label: `7. Staff & RBAC (${staffLoading ? '' : staff.length})`, icon: <UserCheck className="w-3.5 h-3.5" /> },
            { id: 'REPORTS', label: '8. Tax & Ledger BI', icon: <FileSpreadsheet className="w-3.5 h-3.5" /> },
            (() => {
              const openGuestMessages = guestMessages.filter((m) => (m.status || 'open') === 'open').length;
              return { id: 'GUEST_MESSAGES' as any, label: openGuestMessages > 0
                ? `9. Guest Messages (${openGuestMessages} New)`
                : '9. Guest Messages', icon: <Mail className="w-3.5 h-3.5 text-rose-600" /> };
            })(),
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveTab(tab.id as any)}
              className={`px-4 py-2 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap ${
                activeTab === tab.id
                  ? 'bg-neutral-900 text-white shadow-xs'
                  : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-100'
              }`}
            >
              {tab.icon}
              <span>{tab.label}</span>
            </button>
          ))}
          <button
            onClick={() => setCurrentScreen('qr-codes')}
            title="Live QR codes for every table"
            className="px-4 py-2 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap text-emerald-800 hover:bg-emerald-50 border border-emerald-200"
          >
            <QrCode className="w-3.5 h-3.5" />
            <span>QR Codes</span>
          </button>
          <button
            onClick={() => setCurrentScreen('order-lookup')}
            title="Find an order by its receipt token"
            className="px-4 py-2 rounded-lg transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap text-emerald-800 hover:bg-emerald-50 border border-emerald-200 ml-auto"
          >
            <ReceiptText className="w-3.5 h-3.5" />
            <span>Find Order</span>
          </button>
        </div>

        {/* TAB 1: OVERVIEW */}
        {activeTab === 'OVERVIEW' && (
          <div className="space-y-8">
            {/* KPI Metrics Strip */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-neutral-500 text-xs">
                  <span>Today's Gross Sales</span>
                  <TrendingUp className="w-4 h-4 text-emerald-700" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {formatMinorCurrency(grossSalesMinor, activeTenant.currency)}
                </p>
                <p className="text-[11px] text-neutral-500 font-mono">
                  {settledOrders.length} Settled Receipts
                </p>
              </div>

              <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-neutral-500 text-xs">
                  <span>Active Kitchen Tickets</span>
                  <CookingPot className="w-4 h-4 text-amber-600" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {activeOrders.length}
                </p>
                <p className="text-[11px] text-neutral-500 font-mono">
                  Currently in prep queue
                </p>
              </div>

              <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-neutral-500 text-xs">
                  <span>Floor Occupancy</span>
                  <Users className="w-4 h-4 text-blue-600" />
                </div>
                <p className="text-2xl font-bold font-mono tabular-nums text-neutral-900">
                  {occupiedTables} / {tables.length}
                </p>
                <p className="text-[11px] text-neutral-500 font-mono">
                  {tables.length > 0 ? Math.round((occupiedTables / tables.length) * 100) : 0}% Dining Room Capacity
                </p>
              </div>

              <div className="bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-2">
                <div className="flex items-center justify-between text-neutral-500 text-xs">
                  <span>Low Stock Warning</span>
                  <AlertTriangle
                    className={`w-4 h-4 ${lowStockItems.length > 0 ? 'text-rose-600' : 'text-neutral-400'}`}
                  />
                </div>
                <p
                  className={`text-2xl font-bold font-mono tabular-nums ${
                    lowStockItems.length > 0 ? 'text-rose-700' : 'text-neutral-900'
                  }`}
                >
                  {lowStockItems.length} Items
                </p>
                <p className="text-[11px] text-neutral-500 font-mono">Below reorder threshold</p>
              </div>
            </div>

            {/* Quick Chart Preview & Live Orders Grid */}
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
              <div className="lg:col-span-8 bg-white rounded-xl border border-neutral-200 shadow-sm overflow-hidden">
                <div className="p-5 border-b border-neutral-200 flex items-center justify-between">
                  <div>
                    <h3 className="font-bold text-neutral-900 text-sm">Live Service Orders</h3>
                    <p className="text-xs text-neutral-500 mt-0.5">
                      Real-time status across floor tables and kitchen prep stations.
                    </p>
                  </div>
                  <button
                    onClick={() => setCurrentScreen('pos')}
                    className="text-xs font-semibold text-emerald-800 hover:text-emerald-900 flex items-center gap-1 cursor-pointer"
                  >
                    <span>New POS Order</span>
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>

                <div className="divide-y divide-neutral-100 text-xs">
                  {orders.length === 0 ? (
                    <div className="p-10 text-center space-y-3">
                      <div className="w-10 h-10 rounded-full bg-neutral-100 flex items-center justify-center mx-auto text-neutral-400">
                        <UtensilsCrossed className="w-5 h-5 text-neutral-500" />
                      </div>
                      <div>
                        <p className="font-semibold text-neutral-800 text-sm">No live orders currently</p>
                        <p className="text-xs text-neutral-500 mt-0.5 max-w-sm mx-auto">
                          Clean operational state with zero demo orders. Take your first live order on the POS Terminal to see real-time updates.
                        </p>
                      </div>
                      <button
                        onClick={() => setCurrentScreen('pos')}
                        className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 shadow-xs"
                      >
                        <span>Launch POS Terminal</span>
                      </button>
                    </div>
                  ) : (
                    orders.map((order) => (
                      <div key={order.id} className="p-4 flex items-center justify-between hover:bg-neutral-50/50">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-neutral-900">{order.orderNumber}</span>
                            <span className="text-neutral-400"></span>
                            <span className="font-semibold text-neutral-700">Table {order.tableNumber || 'Walk-in'}</span>
                            <span className="text-[10px] uppercase font-mono text-neutral-500">
                              ({order.orderType})
                            </span>
                          </div>
                          <p className="text-[11px] text-neutral-500">
                            {order.items.map((i) => `${i.quantity}x ${i.itemName}`).join(', ')}
                          </p>
                        </div>

                        <div className="text-right space-y-1">
                          <span className="font-mono font-bold text-neutral-900 block">
                            {formatMinorCurrency(order.totalMinor, activeTenant.currency)}
                          </span>
                          <span className="inline-block text-[10px] font-bold px-2 py-0.5 rounded bg-emerald-50 text-emerald-800">
                            {order.status}
                          </span>
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>

              {/* Table Status Snapshot */}
              <div className="lg:col-span-4 bg-white p-5 rounded-xl border border-neutral-200 shadow-sm space-y-4">
                <div className="flex items-center justify-between border-b border-neutral-100 pb-3">
                  <h3 className="font-bold text-sm text-neutral-900">Floor Layout Status</h3>
                  <span className="text-xs font-mono text-neutral-500">{tables.length} Tables</span>
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs">
                  {tables.map((t) => {
                    const isOccupied = t.status === 'OCCUPIED' || t.status === 'BILL_PRINTED';
                    return (
                      <div
                        key={t.id}
                        className={`p-3 rounded-lg border flex flex-col justify-between ${
                          isOccupied
                            ? 'bg-rose-50 border-rose-200 text-rose-900'
                            : 'bg-emerald-50/50 border-emerald-200 text-emerald-900'
                        }`}
                      >
                        <div className="flex items-center justify-between">
                          <span className="font-bold font-mono">Table {t.tableNumber}</span>
                          <span className="text-[10px] font-semibold uppercase">
                            {isOccupied ? 'Occupied' : 'Vacant'}
                          </span>
                        </div>
                        <span className="text-[10px] text-neutral-500 mt-2">
                          {t.section}  {t.seatingCapacity} seats
                        </span>
                      </div>
                    );
                  })}
                </div>

                <button
                  onClick={() => setActiveTab('ANALYTICS')}
                  className="w-full py-2.5 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 border border-emerald-200 rounded-lg transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
                >
                  <TrendingUp className="w-3.5 h-3.5" />
                  <span>View Detailed Analytics & Charts</span>
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: ANALYTICS & CHARTS */}
        {activeTab === 'ANALYTICS' && (
          <AnalyticsCharts
            orders={orders}
            menuItems={menuItems}
            currency={activeTenant.currency}
            onLaunchPOS={() => setCurrentScreen('pos')}
          />
        )}

        {/* TAB 3: ORDERS  universal search, history, details, cancel & refund */}
        {activeTab === 'ORDERS' && <OrdersWorkspace />}

        {/* TAB 4: MENU CATALOG */}
        {activeTab === 'MENU' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Menu Catalog & Dish Photos</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Upload culinary photos, configure dietary classifications, and synchronize instantly to POS and Customer QR Menus.
                </p>
              </div>
              <button
                onClick={() => { setAddDishError(null); setAddDishModalOpen(true); }}
                className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm whitespace-nowrap"
              >
                <Plus className="w-4 h-4" />
                <span>Add New Dish</span>
              </button>
            </div>

            {/* Search + Dietary Filter */}
            <div className="flex flex-col sm:flex-row gap-3 w-full sm:w-auto">
              <div className="relative w-full sm:w-96">
                <span className="absolute left-3 top-3 text-neutral-400 text-[11px]">🔍</span>
                <input
                  type="text"
                  placeholder="Search dishes…"
                  value={menuSearch}
                  onChange={(e) => setMenuSearch(e.target.value)}
                  className="w-full px-3 py-2 pl-9 rounded-lg border border-neutral-300 bg-white text-sm text-neutral-900 placeholder-neutral-400 focus:outline-none focus:ring-2 focus:ring-emerald-600/50 focus:border-emerald-700 transition"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[10px] font-semibold text-neutral-500 uppercase whitespace-nowrap">Diet</span>
                <div className="inline-flex rounded-lg border border-neutral-300 bg-white">
                  <button
                    onClick={() => setMenuDietFilter('ALL')}
                    className={`px-3 py-1 text-xs font-semibold rounded-l-lg transition-colors ${menuDietFilter === 'ALL' ? 'bg-emerald-800 text-white' : 'text-neutral-600 hover:bg-neutral-50'}`}
                  >
                    All
                  </button>
                  <button
                    onClick={() => setMenuDietFilter('VEG')}
                    className={`px-2.5 py-1 text-xs font-semibold transition-colors ${menuDietFilter === 'VEG' ? 'bg-emerald-800 text-white' : 'text-neutral-600 hover:bg-neutral-50'}`}
                    title="Veg only"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-emerald-600 mr-1" />
                    Veg
                  </button>
                  <button
                    onClick={() => setMenuDietFilter('NON_VEG')}
                    className={`px-2.5 py-1 text-xs font-semibold rounded-r-lg transition-colors ${menuDietFilter === 'NON_VEG' ? 'bg-rose-700 text-white' : 'text-neutral-600 hover:bg-neutral-50'}`}
                    title="Non-veg only"
                  >
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-600 mr-1" />
                    Non-Veg
                  </button>
                </div>
              </div>
            </div>


            {/* Category Management */}
            <div className="p-4 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-3">
              <div className="flex items-center justify-between">
                <div>
                  <h4 className="text-sm font-bold text-neutral-900">Category Management</h4>
                  <p className="text-[11px] text-neutral-500 mt-0.5">Manage the categories used to group dishes in the menu catalog.</p>
                </div>
                <button
                  type="button"
                  onClick={() => { setNewCategoryName(''); setAddCategoryError(null); setAddCategoryModalOpen(true); }}
                  className="px-3 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg flex items-center gap-1 cursor-pointer shadow-sm"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Category</span>
                </button>
              </div>
              {categoryActionError && (
                <p className="text-xs text-rose-600">{categoryActionError}</p>
              )}
              <div className="flex flex-wrap gap-2">
                {categories.map((c) => {
                  const isEditing = editingCategoryId === c.id;
                  const isBusy = categoryActionBusy === c.id;
                  return (
                    <span key={c.id} className="inline-flex items-center gap-1.5 px-2.5 py-1.5 bg-white border border-neutral-200 rounded-full text-xs font-medium text-neutral-700">
                      {isEditing ? (
                        <>
                          <input
                            type="text"
                            value={editingCategoryName}
                            onChange={(e) => setEditingCategoryName(e.target.value)}
                            className="w-28 sm:w-36 rounded-md border border-neutral-300 px-2 py-0.5 text-xs outline-none focus:border-emerald-600"
                            autoFocus
                            disabled={isBusy}
                            onKeyDown={(e) => {
                              if (e.key === 'Escape') { setEditingCategoryId(null); setEditingCategoryName(''); }
                            }}
                          />
                          <button
                            type="button"
                            disabled={isBusy || !editingCategoryName.trim()}
                            onClick={async () => {
                              const name = editingCategoryName.trim();
                              if (!name) return;
                              setCategoryActionBusy(c.id);
                              setCategoryActionError(null);
                              try {
                                await api.updateMenuCategory(c.id, { name });
                                window.location.reload();
                              } catch (err: any) {
                                setCategoryActionError(err?.message || 'Could not update category.');
                                setCategoryActionBusy(null);
                              }
                            }}
                            className="rounded p-1 text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 cursor-pointer"
                            aria-label={`Save ${c.name}`}
                          >
                            <Check className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={isBusy}
                            onClick={() => { setEditingCategoryId(null); setEditingCategoryName(''); }}
                            className="rounded p-1 text-neutral-500 hover:bg-neutral-100 cursor-pointer"
                            aria-label="Cancel edit"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </>
                      ) : (
                        <>
                          <span>{c.name}</span>
                          <button
                            type="button"
                            disabled={!!categoryActionBusy}
                            onClick={() => { setCategoryActionError(null); setEditingCategoryId(c.id); setEditingCategoryName(c.name); }}
                            className="rounded p-1 text-neutral-500 hover:text-emerald-700 hover:bg-emerald-50 disabled:opacity-40 cursor-pointer"
                            aria-label={`Edit ${c.name}`}
                            title="Edit category"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            type="button"
                            disabled={!!categoryActionBusy}
                            onClick={() => setCategoryRemoveTarget({ id: c.id, name: c.name })}
                            className="rounded p-1 text-neutral-500 hover:text-rose-600 hover:bg-rose-50 disabled:opacity-40 cursor-pointer"
                            aria-label={`Remove ${c.name}`}
                            title="Remove category"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </>
                      )}
                    </span>
                  );
                })}
                {categories.length === 0 && <span className="text-xs text-neutral-400">No categories yet. Add one above.</span>}
              </div>
            </div>

            {/* In-app confirmation — removing a category also removes its dishes */}
            {categoryRemoveTarget && (
              <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50" onClick={() => setCategoryRemoveTarget(null)}>
                <div
                  role="dialog"
                  aria-modal="true"
                  aria-labelledby="remove-category-title"
                  className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <h3 id="remove-category-title" className="text-base font-bold text-neutral-900">Remove “{categoryRemoveTarget.name}”?</h3>
                      <p className="text-xs text-neutral-600 mt-1 leading-relaxed">
                        Every dish in this category is removed with it. This cannot be undone.
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setCategoryRemoveTarget(null)}
                      aria-label="Close dialog"
                      className="text-neutral-400 hover:text-neutral-800 text-lg leading-none cursor-pointer"
                    >×</button>
                  </div>
                  <div className="flex gap-2 justify-end">
                    <button
                      type="button"
                      onClick={() => setCategoryRemoveTarget(null)}
                      className="px-4 py-2 min-h-9 rounded-lg border border-neutral-300 text-xs font-semibold text-neutral-700 hover:bg-neutral-50 cursor-pointer"
                    >
                      Keep category
                    </button>
                    <button
                      type="button"
                      onClick={() => void confirmRemoveCategory()}
                      className="px-4 py-2 min-h-9 rounded-lg text-xs font-semibold text-white bg-rose-700 hover:bg-rose-800 cursor-pointer"
                    >
                      Remove category
                    </button>
                  </div>
                </div>
              </div>
            )}
            <div className="overflow-x-auto text-xs">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                    <th className="py-3 px-4 font-semibold w-16">Photo</th>
                    <th className="py-3 px-4 font-semibold">Dish Name & Description</th>
                    <th className="py-3 px-4 font-semibold">Category</th>
                    <th className="py-3 px-4 font-semibold">Diet</th>
                    <th className="py-3 px-4 font-semibold font-mono text-right">Price (INR)</th>
                    <th className="py-3 px-4 font-semibold">Stock Status</th>
                    <th className="py-3 px-4 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-100">
                  {filteredMenuItems.map((item) => (
                    <tr key={item.id} className="hover:bg-neutral-50/60 transition-colors">
                      {/* Photo Thumbnail */}
                      <td className="py-3 px-4">
                        {item.imageUrl ? (
                          <DishImage
                            src={item.imageUrl}
                            alt={item.name}
                            className="w-12 h-12 rounded-lg object-cover border border-neutral-200 shadow-2xs"
                            placeholderClassName="w-12 h-12 rounded-lg border border-neutral-200"
                          />
                        ) : (
                          <div className="w-12 h-12 rounded-lg bg-neutral-100 border border-neutral-200 flex items-center justify-center text-neutral-400">
                            <ImageIcon className="w-5 h-5 text-neutral-400" />
                          </div>
                        )}
                      </td>

                      <td className="py-3 px-4">
                        <span className="font-bold text-neutral-900 block text-sm">{item.name}</span>
                        <span className="text-neutral-500 text-[11px] line-clamp-1 max-w-md">
                          {item.description}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-neutral-600 font-medium">
                        {categories.find((c) => c.id === item.categoryId)?.name || 'Curries'}
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`inline-flex items-center gap-1.5 text-[11px] font-semibold ${
                            item.dietaryType === 'VEG' ? 'text-emerald-700' : 'text-rose-700'
                          }`}
                        >
                          <span
                            className={`w-2 h-2 rounded-full ${
                              item.dietaryType === 'VEG' ? 'bg-emerald-600' : 'bg-rose-600'
                            }`}
                          />
                          <span>{item.dietaryType}</span>
                        </span>
                      </td>

                      <td className="py-3 px-4 font-mono font-bold text-neutral-900 text-right">
                        {formatMinorCurrency(item.priceMinor, activeTenant.currency)}
                      </td>

                      <td className="py-3 px-4">
                        <span
                          className={`text-[11px] font-semibold px-2 py-0.5 rounded ${
                            item.isAvailable
                              ? 'bg-emerald-50 text-emerald-800'
                              : 'bg-rose-50 text-rose-800'
                          }`}
                        >
                          {item.isAvailable ? 'AVAILABLE' : 'NOT AVAILABLE'}
                        </span>
                      </td>

                      <td className="py-3 px-4 text-right">
                        <div className="flex items-center justify-end gap-2">
                          <button
                            onClick={() => handleOpenEditDish(item)}
                            className="p-1.5 text-neutral-600 hover:text-emerald-800 hover:bg-neutral-100 rounded transition-colors cursor-pointer"
                            title="Edit dish and photo"
                          >
                            <Edit2 className="w-3.5 h-3.5" />
                          </button>
                          <button
                            onClick={() => toggleItemAvailability(item.id)}
                            className={`px-2 py-1 text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                              item.isAvailable
                                ? 'text-rose-700 hover:bg-rose-50 border border-rose-200'
                                : 'text-emerald-800 hover:bg-emerald-50 border border-emerald-200'
                            }`}
                          >
                            {item.isAvailable ? 'Mark NOT AVAILABLE' : 'Mark Available'}
                          </button>
                          <button
                            onClick={() => handleDeleteDish(item.id, item.name)}
                            className="p-1.5 text-neutral-400 hover:text-rose-600 hover:bg-rose-50 rounded transition-colors cursor-pointer"
                            title="Delete dish"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {menuItems.length > 0 && filteredMenuItems.length === 0 && (
              <div className="text-center py-12">
                <div className="w-12 h-12 rounded-full bg-neutral-100 flex items-center justify-center mx-auto mb-3">
                  <Search className="w-6 h-6 text-neutral-400" />
                </div>
                <p className="text-neutral-500 text-sm">
                  No dishes match "{menuSearch}"{menuDietFilter !== 'ALL' ? ` (${menuDietFilter === 'VEG' ? 'Veg' : 'Non-Veg'})` : ''}.
                </p>
              </div>
            )}
          </div>
        )}
        {activeTab === 'CUSTOMIZE' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <div className="flex items-center gap-2">
                  <h3 className="text-base font-bold text-neutral-900">
                    Customer Page & Digital Storefront Customizer
                  </h3>
                  <span className="text-[10px] font-mono font-bold text-purple-800 bg-purple-50 px-2 py-0.5 rounded border border-purple-200">
                    PUBLIC /m/{activeTenant.slug}
                  </span>
                </div>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Customize the look, banner photo, restaurant story, announcement alerts, Wi-Fi login, and hours for your guests.
                </p>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setCurrentScreen('customer_qr')}
                  className="px-3.5 py-1.5 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Eye className="w-3.5 h-3.5" />
                  <span>Preview Customer Menu</span>
                </button>
              </div>
            </div>

            {saveSuccessNotification && (
              <div className="p-3.5 bg-emerald-50 border border-emerald-200 text-emerald-800 rounded-xl text-xs font-semibold flex items-center gap-2 animate-fadeIn">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                <span>
                  Customer storefront settings saved successfully! Changes are live immediately at /m/{activeTenant.slug}.
                </span>
              </div>
            )}


            <form onSubmit={handleSaveCustomerPageConfig} className="space-y-6 text-xs">
              {/* SECTION: Basic Restaurant Info */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <Store className="w-4 h-4 text-emerald-800" />
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Basic Restaurant Details
                  </h4>
                </div>
                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">Restaurant Name</label>
                    <input type="text" value={customRestaurantName} onChange={(e) => setCustomRestaurantName(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs" placeholder="e.g. Dimsum Box" />
                  </div>
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">Contact Phone</label>
                    <input type="tel" value={customPhone} onChange={(e) => setCustomPhone(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono" placeholder="+91 98000 00000" />
                  </div>
                  <div className="md:col-span-2">
                    <label className="block text-neutral-700 font-semibold mb-1">Address</label>
                    <input type="text" value={customAddress} onChange={(e) => setCustomAddress(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs" placeholder="Full restaurant address" />
                  </div>
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">Contact Email</label>
                    <input type="email" value={customContactEmail} onChange={(e) => setCustomContactEmail(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs" placeholder="restaurant@example.com" />
                  </div>
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">GSTIN</label>
                    <input type="text" value={customTaxGstin} onChange={(e) => setCustomTaxGstin(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono" placeholder="GST number" />
                  </div>
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">Currency</label>
                    <select value={customCurrency} onChange={(e) => setCustomCurrency(e.target.value)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs">
                      <option value="INR">INR (₹)</option>
                      <option value="USD">USD ($)</option>
                      <option value="EUR">EUR ()</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-neutral-700 font-semibold mb-1">Theme Style</label>
                    <select value={customThemeStyle} onChange={(e) => setCustomThemeStyle(e.target.value as any)} className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs">
                      <option value="rose">Rose</option>
                      <option value="emerald">Emerald</option>
                      <option value="amber">Amber</option>
                      <option value="indigo">Indigo</option>
                      <option value="slate">Slate</option>
                      <option value="violet">Violet</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* SECTION: Banner Image & Visuals */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <ImageIcon className="w-4 h-4 text-emerald-800" />
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Storefront Banner & Hero Image
                  </h4>
                </div>

                <ImageUploadPicker
                  label="Restaurant Header Photo (Displays at the top of the Customer Digital Menu)"
                  currentImageUrl={customBannerUrl}
                  onImageChange={(newUrl) => setCustomBannerUrl(newUrl)}
                  type="BANNER"
                  helpText="Choose a high-resolution photo of your dining hall, rooftop, or upload your own interior photo."
                />

                <ImageUploadPicker
                  label="Logo Image (Upload file, pick preset, or paste URL)"
                  currentImageUrl={customLogoUrl}
                  onImageChange={(newUrl) => setCustomLogoUrl(newUrl)}
                  type="AVATAR"
                  aspectRatio="avatar"
                  helpText="Shown in the header of your customer menu. Leave blank for no logo. Supports JPG, PNG, WebP up to 5MB."
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Restaurant Tagline / Subtitle
                    </label>
                    <input
                      type="text"
                      value={customTagline}
                      onChange={(e) => setCustomTagline(e.target.value)}
                      placeholder="e.g. Royal North Indian & Awadhi Fine Dining"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Brand Accent Theme
                    </label>
                    <select
                      value={customBrandColor}
                      onChange={(e) => setCustomBrandColor(e.target.value)}
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    >
                      <option value="#065f46">Royal Emerald (#065f46) - Default</option>
                      <option value="#312e81">Indigo Velvet (#312e81)</option>
                      <option value="#831843">Rose Gold (#831843)</option>
                      <option value="#78350f">Warm Amber / Terracotta (#78350f)</option>
                      <option value="#171717">Modern Noir Slate (#171717)</option>
                    </select>
                  </div>
                </div>
              </div>

              {/* SECTION: Announcements & Highlights */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center justify-between border-b border-neutral-200/60 pb-2">
                  <div className="flex items-center gap-2">
                    <Megaphone className="w-4 h-4 text-purple-700" />
                    <h4 className="font-bold text-neutral-900 text-sm">
                      Customer Announcement Notice
                    </h4>
                  </div>
                  <label className="flex items-center gap-2 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={customAnnouncementActive}
                      onChange={(e) => setCustomAnnouncementActive(e.target.checked)}
                      className="w-4 h-4 text-emerald-800 rounded focus:ring-emerald-700 cursor-pointer"
                    />
                    <span className="font-semibold text-neutral-700">Display on Customer Page</span>
                  </label>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Announcement Banner Text
                  </label>
                  <input
                    type="text"
                    value={customAnnouncement}
                    onChange={(e) => setCustomAnnouncement(e.target.value)}
                    placeholder="e.g. Live Sufi Ghazal night every Friday | Reserve priority banquet seating."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                  <p className="text-[10px] text-neutral-400 mt-1">
                    Appears prominently as a high-visibility badge banner at the top of the customer mobile menu.
                  </p>
                </div>
              </div>

              {/* SECTION: Story & Operating Info */}
              <div className="p-5 bg-neutral-50/70 rounded-xl border border-neutral-200 space-y-4">
                <div className="flex items-center gap-2 border-b border-neutral-200/60 pb-2">
                  <Sparkles className="w-4 h-4 text-amber-700" />
                  <h4 className="font-bold text-neutral-900 text-sm">
                    Culinary Story & Table Amenities
                  </h4>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Restaurant Story / About Us
                  </label>
                  <textarea
                    rows={2}
                    value={customStory}
                    onChange={(e) => setCustomStory(e.target.value)}
                    placeholder="Preserving ancient culinary traditions..."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Operating Hours</label>
                    <input
                      type="text"
                      value={customOpeningHours}
                      onChange={(e) => setCustomOpeningHours(e.target.value)}
                      placeholder="12:00 PM  11:30 PM (Daily)"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Guest Wi-Fi SSID</label>
                    <input
                      type="text"
                      value={customWifiSsid}
                      onChange={(e) => setCustomWifiSsid(e.target.value)}
                      placeholder="GrandHaveli_Guest"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">
                      Guest Wi-Fi Password
                    </label>
                    <input
                      type="text"
                      value={customWifiPassword}
                      onChange={(e) => setCustomWifiPassword(e.target.value)}
                      placeholder="royalhospitality"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs font-mono"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Instagram Handle</label>
                    <input
                      type="text"
                      value={customInstagram}
                      onChange={(e) => setCustomInstagram(e.target.value)}
                      placeholder="@thegrandhaveli"
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Google Maps Location URL</label>
                    <input
                      type="url"
                      value={customGoogleMapsUrl}
                      onChange={(e) => setCustomGoogleMapsUrl(e.target.value)}
                      placeholder="https://maps.google.com/?q=..."
                      className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                    />
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Order on Zomato URL</label>
                  <input
                    type="url"
                    value={customZomatoUrl}
                    onChange={(e) => setCustomZomatoUrl(e.target.value)}
                    placeholder="https://www.zomato.com/..."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                  <p className="mt-1 text-[11px] text-neutral-500">
                    Shown as Order on Zomato in the guest QR menus three-dot menu.
                  </p>
                </div>
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Order on Swiggy URL</label>
                  <input
                    type="url"
                    value={customSwiggyUrl}
                    onChange={(e) => setCustomSwiggyUrl(e.target.value)}
                    placeholder="https://www.swiggy.com/..."
                    className="w-full px-3 py-2 bg-white border border-neutral-200 rounded-lg text-xs"
                  />
                  <p className="mt-1 text-[11px] text-neutral-500">
                    Shown as "Order on Swiggy" in the guest QR menu three-dot menu. Leave blank to hide.
                  </p>
                </div>
              </div>

              {/* Submit Action */}
              <div className="flex justify-end gap-3 pt-3 border-t border-neutral-200">
                <button
                  type="submit"
                  className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg shadow-sm transition-colors cursor-pointer flex items-center gap-2"
                >
                  <Check className="w-4 h-4" />
                  <span>Save & Publish Changes Live</span>
                </button>
              </div>
            </form>

            {/* Coupon codes manager */}
            <div className="pt-6 border-t border-neutral-100 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                  <TicketPercent className="w-4 h-4 text-emerald-700" />
                  Promo & Coupon Codes
                </h4>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Guests redeem these at checkout on the QR menu (and staff at POS). Discounts are applied server-side.
                </p>
              </div>

              <form onSubmit={handleCreateCoupon} className="flex flex-wrap items-end gap-2">
                <div>
                  <label className="text-[11px] font-semibold text-neutral-600 block mb-1">Code</label>
                  <input
                    type="text"
                    value={couponCodeInput}
                    onChange={(e) => setCouponCodeInput(e.target.value.toUpperCase())}
                    placeholder="WELCOME10"
                    className="w-40 px-3 py-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-semibold text-neutral-600 block mb-1">Discount %</label>
                  <input
                    type="number"
                    min={1}
                    max={100}
                    value={couponPctInput}
                    onChange={(e) => setCouponPctInput(Math.min(100, Math.max(1, Number(e.target.value) || 1)))}
                    className="w-24 px-3 py-2 text-xs bg-neutral-50 border border-neutral-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-700 font-mono"
                  />
                </div>
                <button
                  type="submit"
                  disabled={couponBusy || !couponCodeInput.trim()}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg disabled:opacity-40 cursor-pointer"
                >
                  {couponBusy ? 'Adding' : 'Add code'}
                </button>
              </form>

              {couponMsg && (
                <div className="text-[11px] text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3 py-2">{couponMsg}</div>
              )}

              {coupons.length === 0 ? (
                <p className="text-[11px] text-neutral-400">No coupon codes yet. Add one above to run a promotion.</p>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {coupons.map((c) => (
                    <span
                      key={c.code}
                      className="inline-flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 border border-emerald-200 text-xs font-mono font-bold text-emerald-900"
                    >
                      {c.code}  {c.percentOff}% off
                      <button
                        onClick={() => handleDeleteCoupon(c.code)}
                        className="text-rose-600 hover:text-rose-800 cursor-pointer"
                        aria-label={`Delete ${c.code}`}
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </span>
                  ))}
                </div>
              )}
            </div>

            {/* Table QR codes */}
            <div className="pt-6 border-t border-neutral-100 space-y-4">
              <div>
                <h4 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                  <QrCode className="w-4 h-4 text-emerald-700" />
                  Table QR Codes
                </h4>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Scan to open this menu. Table codes auto-select the guest's table; download the PNG to print.
                </p>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                <div className="p-3 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col items-center gap-2">
                  <span className="font-mono font-bold text-[11px] text-neutral-900">All tables</span>
                  <QRCodeImage
                    value={`${activeTenant.customDomain ? `https://${String(activeTenant.customDomain).replace(/^https?:\/\//, '').replace(/\/$/, '')}` : (typeof window !== 'undefined' ? window.location.origin : '')}/m/${activeTenant.slug}`}
                    size={120}
                    alt="Master menu QR"
                    downloadable
                    downloadName={`${activeTenant.slug}-menu.png`}
                  />
                </div>
                {tables.map((t) => (
                  <div key={t.id} className="p-3 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col items-center gap-2">
                    <span className="font-mono font-bold text-[11px] text-neutral-900">Table {t.tableNumber}</span>
                    <QRCodeImage
                      value={`${activeTenant.customDomain ? `https://${String(activeTenant.customDomain).replace(/^https?:\/\//, '').replace(/\/$/, '')}` : (typeof window !== 'undefined' ? window.location.origin : '')}/m/${activeTenant.slug}?table=${encodeURIComponent(t.tableNumber)}`}
                      size={120}
                      alt={`QR for table ${t.tableNumber}`}
                      downloadable
                      downloadName={`${activeTenant.slug}-table-${t.tableNumber}.png`}
                    />
                  </div>
                ))}
                {tables.length === 0 && (
                  <p className="text-[11px] text-neutral-400 col-span-full">
                    No tables configured yet  add tables from the onboarding wizard to generate table-specific codes.
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        {/* TAB 5: INVENTORY & PURCHASING */}
        {activeTab === 'INVENTORY' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <h3 className="text-base font-bold text-neutral-900">
                  Ingredient Stock Ledger
                </h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  Counts you record are saved to this restaurant&apos;s workspace on the server.
                  Stock is adjusted by hand  nothing is deducted automatically when an order is
                  fired at the POS.
                </p>
              </div>

              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-xs font-mono text-neutral-600 bg-neutral-100 px-3 py-1 rounded">
                  Manual tracking  saved on server
                </span>
                <button
                  onClick={() => setShowAddIngredient((v) => !v)}
                  className="px-3.5 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add ingredient</span>
                </button>
              </div>
            </div>

            {inventoryError && (
              <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
                <span>
                  Could not read stock from the server: {inventoryError} Values below are the last
                  ones the server confirmed.
                </span>
              </div>
            )}

            {ingMsg && (
              <div
                className={`p-3 text-xs rounded-xl border flex items-start gap-2 ${
                  ingMsg.kind === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {ingMsg.kind === 'ok' ? (
                  <Check className="w-4 h-4 shrink-0 mt-0.5" />
                ) : (
                  <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                )}
                <span>{ingMsg.text}</span>
              </div>
            )}

            {showAddIngredient && (
              <form
                onSubmit={handleAddIngredient}
                className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl space-y-3 text-xs"
              >
                <h3 className="text-xs font-bold text-emerald-900">Add ingredient to the stock ledger</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <div className="sm:col-span-2">
                    <label className="block text-neutral-600 font-medium mb-1">Ingredient name</label>
                    <input
                      type="text"
                      required
                      maxLength={120}
                      value={ingName}
                      onChange={(e) => setIngName(e.target.value)}
                      placeholder="e.g. Artisanal Malai Paneer"
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Category</label>
                    <input
                      type="text"
                      maxLength={60}
                      value={ingCategory}
                      onChange={(e) => setIngCategory(e.target.value)}
                      placeholder="e.g. Dairy"
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Unit</label>
                    <input
                      type="text"
                      required
                      maxLength={16}
                      value={ingUnit}
                      onChange={(e) => setIngUnit(e.target.value)}
                      placeholder="kg"
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Current stock</label>
                    <input
                      type="number"
                      min={0}
                      step="0.001"
                      required
                      value={ingStock}
                      onChange={(e) => setIngStock(Number(e.target.value))}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Reorder threshold</label>
                    <input
                      type="number"
                      min={0}
                      step="0.001"
                      value={ingThreshold}
                      onChange={(e) => setIngThreshold(Number(e.target.value))}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg font-mono"
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">
                      Cost per unit ({activeTenant.currency})
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="0.01"
                      value={ingCost}
                      onChange={(e) => setIngCost(Number(e.target.value))}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg font-mono"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-neutral-600 font-medium mb-1">Supplier</label>
                    <input
                      type="text"
                      maxLength={120}
                      value={ingSupplier}
                      onChange={(e) => setIngSupplier(e.target.value)}
                      placeholder="Optional"
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddIngredient(false)}
                    className="px-3 py-1.5 text-xs text-neutral-600 hover:text-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={ingBusy}
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg shadow-xs disabled:opacity-50"
                  >
                    {ingBusy ? 'Saving' : 'Add ingredient'}
                  </button>
                </div>
              </form>
            )}

            {inventoryLoading && inventory.length === 0 ? (
              <p className="py-6 text-center text-xs text-neutral-500">
                Loading the stock ledger from the server
              </p>
            ) : inventory.length === 0 ? (
              <div className="p-8 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-300 text-xs text-neutral-500 space-y-2">
                <p className="font-semibold text-neutral-700">
                  {inventoryError ? 'No stock data to show right now.' : 'No ingredients tracked yet.'}
                </p>
                <p>
                  {inventoryError
                    ? 'The server could not be reached, so nothing is displayed here rather than substitute sample data.'
                    : 'Add your first ingredient above to start recording counts by hand.'}
                </p>
              </div>
            ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              {inventory.map((inv) => {
                const isLow = hasAdvancedInventory && inv.currentStock <= inv.reorderThreshold;
                return (
                  <div
                    key={inv.id}
                    className={`p-4 rounded-xl border flex flex-col justify-between ${
                      isLow
                        ? 'bg-rose-50/60 border-rose-300 ring-1 ring-rose-200'
                        : 'bg-neutral-50 border-neutral-200'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-semibold text-neutral-500">{inv.category}</span>
                        {isLow && (
                          <span className="text-[10px] font-bold text-rose-700 bg-rose-100 px-2 py-0.5 rounded">
                            REORDER ALERT
                          </span>
                        )}
                      </div>

                      <h4 className="font-bold text-neutral-900 text-sm">{inv.name}</h4>

                      <div className="pt-2">
                        <span className="text-2xl font-bold font-mono text-neutral-900">
                          {inv.currentStock} {inv.unit}
                        </span>
                        <p className="text-[11px] text-neutral-500 font-mono mt-0.5">
                          Threshold: {inv.reorderThreshold} {inv.unit}
                        </p>
                      </div>

                      <p className="text-[11px] text-neutral-600">Supplier: {inv.supplierName || ''}</p>
                    </div>

                    <div className="pt-4 border-t border-neutral-200/60 mt-3 flex items-center justify-between">
                      <button
                        onClick={() => handleRestock(inv)}
                        disabled={restockBusy !== null}
                        className="text-xs font-semibold text-emerald-800 hover:underline cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                        title="Adds 10 units and saves the new count on the server"
                      >
                        {restockBusy === inv.id ? 'Saving' : `+ Restock 10 ${inv.unit}`}
                      </button>
                      <span className="font-mono text-[11px] text-neutral-500">
                        {formatMinorCurrency(inv.costPerUnitMinor, activeTenant.currency)}/{inv.unit}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
            )}
          </div>
        )}

        {/* TAB 6: STAFF & RBAC */}
        {activeTab === 'STAFF' && (
  !['OWNER', 'MANAGER'].includes(activeRole) ? (
    <div className="p-8 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-300 text-xs text-neutral-500 space-y-2">
      <p className="font-semibold text-neutral-700">Staff management is available to owners and managers only.</p>
      <p>Your current role is <span className="font-mono">{activeRole}</span>. Ask your restaurant owner to invite or remove staff members.</p>
    </div>
  ) : (
    <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
        <div>
          <h3 className="text-base font-bold text-neutral-900">Authorized Staff &amp; Role Permissions</h3>
          <p className="text-xs text-neutral-500 mt-0.5">Memberships are read from this restaurant's workspace on the server.</p>
        </div>
        {activeRole === 'OWNER' ? (
          <button onClick={() => { setInviteError(null); setInviteModalOpen(true); }} className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg flex items-center gap-1.5 cursor-pointer shadow-sm">
            <span>Invite Staff Member</span>
          </button>
        ) : (
          <span className="text-xs text-neutral-600 bg-neutral-100 px-3 py-2 rounded-lg">Only an owner can invite or remove staff</span>
        )}
      </div>
      {staffError && (
        <div className="p-3 bg-amber-50 border border-amber-200 text-amber-900 text-xs rounded-xl">
          Could not refresh the staff list from the server: {staffError}
        </div>
      )}
      {staffLoading && staff.length === 0 ? (
        <p className="py-6 text-center text-xs text-neutral-500">Loading staff from the server</p>
      ) : staff.length === 0 ? (
        <div className="p-8 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-300 text-xs text-neutral-500">
          {staffError ? 'Staff list unavailable.' : 'No staff members yet.'}
        </div>
      ) : (
        <div className="overflow-x-auto text-xs">
          <table className="w-full text-left border-collapse">
            <thead>
              <tr className="bg-neutral-50 border-b border-neutral-200 text-neutral-700">
                <th className="py-3 px-4 font-semibold">Staff Member</th>
                <th className="py-3 px-4 font-semibold">Role</th>
                <th className="py-3 px-4 font-semibold">Contact</th>
                <th className="py-3 px-4 font-semibold">Status</th>
                {activeRole === 'OWNER' && <th className="py-3 px-4 font-semibold text-right">Action</th>}
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-100">
              {staff.map((s) => (
                <tr key={s.id} className="hover:bg-neutral-50/60">
                  <td className="py-3.5 px-4 font-bold text-neutral-900">{s.fullName}</td>
                  <td className="py-3.5 px-4">
                    <span className="text-[11px] font-mono font-semibold text-neutral-800 bg-neutral-100 px-2.5 py-0.5 rounded">{s.role}</span>
                  </td>
                  <td className="py-3.5 px-4 text-neutral-600 font-mono">{s.email}{s.phone ? '  ' + s.phone : ''}</td>
                  <td className="py-3.5 px-4">
                    <span className="text-[11px] font-semibold text-emerald-800 bg-emerald-50 px-2 py-0.5 rounded">{s.status}</span>
                  </td>
                  {activeRole === 'OWNER' && (
                    <td className="py-3.5 px-4 text-right">
                      {s.role === 'OWNER' ? (
                        <span className="text-[11px] text-neutral-400">Owner</span>
                      ) : (
                        <button onClick={() => handleRemoveStaff(s)} disabled={staffRowBusy === s.id} className="text-xs font-semibold text-rose-600 hover:underline cursor-pointer disabled:opacity-50">
                          {staffRowBusy === s.id ? 'Removing' : 'Remove'}
                        </button>
                      )}
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
)}

{/* TAB 7: SALES & GST REPORTS */}
        {/* TAB 9: GUEST MESSAGES  standalone inbox so the owner always finds contact-form submissions */}
        {activeTab === 'GUEST_MESSAGES' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-4">
            <div>
              <h3 className="text-base font-bold text-neutral-900">Guest Messages</h3>
              <p className="text-xs text-neutral-500 mt-0.5">
                Every message sent from the Contact restaurant form on your published QR menu. Tap Call or Reply to answer the guest; Mark done keeps the inbox clean.
              </p>
            </div>
            {guestMessagesCard}
          </div>
        )}

        {activeTab === 'REPORTS' && (
          <div className="bg-white rounded-2xl border border-neutral-200 shadow-sm p-6 space-y-6">
            {/* Day-End Closing Report (Z-Report) — the sheet a restaurant closes the day on */}
            <section id="day-end-print" className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-5 space-y-4">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h4 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                    <FileSpreadsheet className="w-4 h-4 text-emerald-700" /> Day-End Closing (Z-Report)
                  </h4>
                  <p className="text-[11px] text-neutral-600 mt-0.5">
                    Close the day: gross sales, discounts, GST, net sales, payment split, item &amp; category sales,
                    cash drawer reconciliation and closing stock.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    value={dayEndDate}
                    max={new Date().toISOString().slice(0, 10)}
                    onChange={(e) => { setDayEndDate(e.target.value); void loadDayEnd(e.target.value); }}
                    className="px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                  <button
                    onClick={() => void loadDayEnd()}
                    disabled={dayEndLoading}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                  >
                    {dayEndLoading ? 'Loading…' : 'Load sheet'}
                  </button>
                  <button
                    onClick={() => window.print()}
                    disabled={!dayEndSheet}
                    className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 cursor-pointer"
                  >
                    Print
                  </button>
                  {hasAdvancedReports && (
                    <button
                      onClick={() => void handleDayEndCsv()}
                      disabled={dayEndBusy || !dayEndSheet}
                      className="px-3 py-1.5 text-xs font-semibold rounded-lg bg-white border border-neutral-300 text-neutral-700 hover:bg-neutral-100 disabled:opacity-50 cursor-pointer"
                    >
                      Export CSV
                    </button>
                  )}
                </div>
              </div>

              {dayEndMsg && (
                <p className={`text-xs ${dayEndMsg.kind === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>{dayEndMsg.text}</p>
              )}

              {!dayEndSheet ? (
                <p className="text-xs text-neutral-500 italic">Pick a date and load the closing sheet.</p>
              ) : (
                <>
                  {/* Headline numbers */}
                  <div className="grid grid-cols-2 md:grid-cols-3 lg:grid-cols-6 gap-2">
                    {[
                      { label: 'Gross sales', value: dayEndSheet.sales.grossMinor, tone: 'text-neutral-900' },
                      { label: 'Discounts', value: dayEndSheet.sales.discountMinor, tone: 'text-rose-700' },
                      { label: 'Taxable value', value: dayEndSheet.gst.taxableMinor, tone: 'text-neutral-900' },
                      { label: 'GST collected', value: dayEndSheet.gst.totalTaxMinor, tone: 'text-neutral-900' },
                      { label: 'Net sales', value: dayEndSheet.sales.netMinor, tone: 'text-emerald-700' },
                      { label: 'Pending (unpaid)', value: dayEndSheet.sales.pendingMinor, tone: 'text-amber-700' },
                    ].map((t) => (
                      <div key={t.label} className="rounded-xl border border-neutral-200 bg-white px-3 py-2">
                        <p className="text-[10px] text-neutral-500">{t.label}</p>
                        <p className={`text-base font-bold font-mono ${t.tone}`}>{formatMinorCurrency(t.value, activeTenant.currency)}</p>
                      </div>
                    ))}
                  </div>

                  {/* Order counts */}
                  <div className="flex flex-wrap gap-4 text-[11px] text-neutral-600">
                    <span><strong className="text-neutral-900">{dayEndSheet.orders.total}</strong> orders</span>
                    <span><strong className="text-emerald-700">{dayEndSheet.orders.paid}</strong> paid</span>
                    <span><strong className="text-amber-700">{dayEndSheet.orders.unpaid}</strong> unpaid</span>
                    <span><strong className="text-neutral-900">{dayEndSheet.orders.refunded}</strong> refunded</span>
                    <span><strong className="text-rose-700">{dayEndSheet.orders.cancelled}</strong> cancelled</span>
                    <span>Refunds: <strong className="text-neutral-900">{formatMinorCurrency(dayEndSheet.sales.refundedMinor, activeTenant.currency)}</strong></span>
                  </div>

                  <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                    {/* Payment split */}
                    <div className="rounded-xl border border-neutral-200 bg-white p-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-2">Payment split</p>
                      {dayEndSheet.paymentSplit.length === 0 ? (
                        <p className="text-xs text-neutral-500">No settled orders on this date.</p>
                      ) : (
                        <table className="w-full text-xs">
                          <tbody>
                            {dayEndSheet.paymentSplit.map((p: any) => (
                              <tr key={p.label} className="border-b border-neutral-100 last:border-0">
                                <td className="py-1.5">{p.label}</td>
                                <td className="py-1.5 text-right font-mono text-neutral-500">{p.count}</td>
                                <td className="py-1.5 text-right font-mono font-semibold">{formatMinorCurrency(p.amountMinor, activeTenant.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </div>

                    {/* Order type + GST */}
                    <div className="rounded-xl border border-neutral-200 bg-white p-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-2">Order type</p>
                      {dayEndSheet.orderTypeSplit.length === 0 ? (
                        <p className="text-xs text-neutral-500">—</p>
                      ) : (
                        <table className="w-full text-xs">
                          <tbody>
                            {dayEndSheet.orderTypeSplit.map((o: any) => (
                              <tr key={o.label} className="border-b border-neutral-100 last:border-0">
                                <td className="py-1.5">{o.label}</td>
                                <td className="py-1.5 text-right font-mono text-neutral-500">{o.count}</td>
                                <td className="py-1.5 text-right font-mono font-semibold">{formatMinorCurrency(o.amountMinor, activeTenant.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mt-3 mb-1">GST summary</p>
                      <table className="w-full text-xs">
                        <tbody>
                          <tr className="border-b border-neutral-100">
                            <td className="py-1.5">Taxable value</td>
                            <td className="py-1.5 text-right font-mono">{formatMinorCurrency(dayEndSheet.gst.taxableMinor, activeTenant.currency)}</td>
                          </tr>
                          <tr className="border-b border-neutral-100">
                            <td className="py-1.5">CGST</td>
                            <td className="py-1.5 text-right font-mono">{formatMinorCurrency(dayEndSheet.gst.cgstMinor, activeTenant.currency)}</td>
                          </tr>
                          <tr>
                            <td className="py-1.5">SGST</td>
                            <td className="py-1.5 text-right font-mono">{formatMinorCurrency(dayEndSheet.gst.sgstMinor, activeTenant.currency)}</td>
                          </tr>
                        </tbody>
                      </table>
                    </div>

                    {/* Cash drawer */}
                    <form onSubmit={handleCloseDayEnd} className="rounded-xl border border-neutral-200 bg-white p-4 space-y-2">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500">Cash drawer</p>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-neutral-600">Cash sales today</span>
                        <span className="font-mono font-semibold">{formatMinorCurrency(dayEndSheet.cash.cashSalesMinor, activeTenant.currency)}</span>
                      </div>
                      <div className="flex items-center justify-between text-xs">
                        <span className="text-neutral-600">Expected in drawer</span>
                        <span className="font-mono font-semibold">{formatMinorCurrency(dayEndSheet.cash.expectedCashMinor, activeTenant.currency)}</span>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-neutral-600 mb-1" htmlFor="opening-cash">Opening cash (₹)</label>
                          <input
                            id="opening-cash"
                            type="number"
                            min={0}
                            step="0.01"
                            value={openingCashInput}
                            onChange={(e) => setOpeningCashInput(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-neutral-600 mb-1" htmlFor="counted-cash">Counted cash (₹)</label>
                          <input
                            id="counted-cash"
                            type="number"
                            min={0}
                            step="0.01"
                            value={countedCashInput}
                            onChange={(e) => setCountedCashInput(e.target.value)}
                            className="w-full px-2.5 py-1.5 text-xs font-mono border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                          />
                        </div>
                      </div>
                      <div className="flex items-center justify-between text-xs pt-1">
                        <span className="text-neutral-600">Variance</span>
                        <span className={`font-mono font-bold ${dayEndSheet.cash.varianceMinor === 0 ? 'text-emerald-700' : 'text-rose-700'}`}>
                          {formatMinorCurrency(dayEndSheet.cash.varianceMinor, activeTenant.currency)}
                        </span>
                      </div>
                      <input
                        value={dayEndNotes}
                        onChange={(e) => setDayEndNotes(e.target.value)}
                        placeholder="Closing note (optional)"
                        maxLength={500}
                        className="w-full px-2.5 py-1.5 text-xs border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                      />
                      <button
                        type="submit"
                        disabled={dayEndBusy}
                        className="w-full px-3 py-2 text-xs font-semibold rounded-lg bg-emerald-800 text-white hover:bg-emerald-900 disabled:opacity-50 cursor-pointer"
                      >
                        {dayEndBusy ? 'Saving…' : dayEndSheet.cash.closed ? 'Update closing entry' : 'Close the day'}
                      </button>
                      {dayEndSheet.cash.closed && (
                        <p className="text-[10px] text-neutral-500">
                          Closed at {new Date(dayEndSheet.cash.closedAt).toLocaleString('en-IN')} · expected {formatMinorCurrency(dayEndSheet.cash.expectedCashMinor, activeTenant.currency)}
                        </p>
                      )}
                    </form>
                  </div>

                  {/* Item + category sales */}
                  <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
                    <div className="rounded-xl border border-neutral-200 bg-white p-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-2">Item sales</p>
                      {dayEndSheet.itemSales.length === 0 ? (
                        <p className="text-xs text-neutral-500">No items sold on this date.</p>
                      ) : (
                        <div className="max-h-64 overflow-y-auto">
                          <table className="w-full text-xs">
                            <tbody>
                              {dayEndSheet.itemSales.map((i: any) => (
                                <tr key={i.itemName} className="border-b border-neutral-100 last:border-0">
                                  <td className="py-1.5 pr-2">{i.itemName}</td>
                                  <td className="py-1.5 text-right font-mono text-neutral-500">×{i.quantity}</td>
                                  <td className="py-1.5 text-right font-mono font-semibold">{formatMinorCurrency(i.amountMinor, activeTenant.currency)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                    <div className="rounded-xl border border-neutral-200 bg-white p-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-2">Category sales</p>
                      {dayEndSheet.categorySales.length === 0 ? (
                        <p className="text-xs text-neutral-500">No category sales on this date.</p>
                      ) : (
                        <div className="max-h-64 overflow-y-auto">
                          <table className="w-full text-xs">
                            <tbody>
                              {dayEndSheet.categorySales.map((c: any) => (
                                <tr key={c.category} className="border-b border-neutral-100 last:border-0">
                                  <td className="py-1.5 pr-2">{c.category}</td>
                                  <td className="py-1.5 text-right font-mono text-neutral-500">×{c.quantity}</td>
                                  <td className="py-1.5 text-right font-mono font-semibold">{formatMinorCurrency(c.amountMinor, activeTenant.currency)}</td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Closing stock */}
                  {dayEndSheet.closingStock.length > 0 && (
                    <div className="rounded-xl border border-neutral-200 bg-white p-4">
                      <p className="text-[11px] font-bold uppercase tracking-wide text-neutral-500 mb-2">
                        Closing stock · value {formatMinorCurrency(dayEndSheet.closingStockValueMinor, activeTenant.currency)}
                      </p>
                      <div className="max-h-56 overflow-y-auto">
                        <table className="w-full text-xs">
                          <tbody>
                            {dayEndSheet.closingStock.map((s: any) => (
                              <tr key={s.id} className="border-b border-neutral-100 last:border-0">
                                <td className="py-1.5 pr-2">{s.name}</td>
                                <td className="py-1.5 pr-2 text-neutral-500">{s.category}</td>
                                <td className="py-1.5 text-right font-mono">{s.quantity} {s.unit}</td>
                                <td className="py-1.5 text-right font-mono font-semibold">{formatMinorCurrency(s.valueMinor, activeTenant.currency)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    </div>
                  )}
                </>
              )}
            </section>

            {/* Tax configuration (rate + tax ID) */}
            <form onSubmit={handleSaveTaxSettings} className="p-4 rounded-xl bg-emerald-50/60 border border-emerald-200 space-y-3">
              <div>
                <h4 className="text-sm font-bold text-neutral-900 flex items-center gap-2">
                  <ReceiptText className="w-4 h-4 text-emerald-700" /> Tax settings
                </h4>
                <p className="text-[11px] text-neutral-500 mt-0.5">
                  Applies to POS tickets and guest QR orders. Tax ID appears on the order ledger.
                </p>
              </div>
              <div className="grid sm:grid-cols-[160px_1fr_auto] gap-3 items-end">
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="tax-rate">Tax rate (%)</label>
                  <input
                    id="tax-rate"
                    type="number"
                    min={0}
                    max={100}
                    step="0.01"
                    value={taxRateInput}
                    onChange={(e) => setTaxRateInput(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-semibold text-neutral-600 mb-1" htmlFor="tax-gstin">Tax ID / GSTIN (optional)</label>
                  <input
                    id="tax-gstin"
                    type="text"
                    value={taxGstinInput}
                    onChange={(e) => setTaxGstinInput(e.target.value.toUpperCase())}
                    placeholder="e.g. 22AAAAA0000A1Z5"
                    maxLength={15}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-neutral-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600/30"
                  />
                </div>
                <button
                  type="submit"
                  disabled={taxSaving}
                  className="px-4 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 disabled:opacity-50 rounded-lg cursor-pointer"
                >
                  {taxSaving ? 'Saving' : 'Save tax settings'}
                </button>
              </div>
              {taxMsg && (
                <p className={`text-xs ${taxMsg.kind === 'ok' ? 'text-emerald-700' : 'text-rose-600'}`}>{taxMsg.text}</p>
              )}
            </form>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pb-4 border-b border-neutral-100">
              <div>
                <h3 className="text-base font-bold text-neutral-900">Tax Breakdown & Revenue Ledger</h3>
                <p className="text-xs text-neutral-500 mt-0.5">
                  GST-ready reporting with real receipts from settled orders.
                </p>
              </div>

              <div className="flex items-center gap-2">
                {hasAdvancedReports ? (
                  <button
                    onClick={() => void handleExportSalesCsv()}
                    disabled={csvBusy}
                    className="px-3.5 py-1.5 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
                    title="Downloads the server-generated sales audit CSV for this restaurant"
                  >
                    <Download className="w-3.5 h-3.5" />
                    <span>{csvBusy ? 'Preparing' : 'Export CSV'}</span>
                  </button>
                ) : (
                  <span className="text-[11px] text-neutral-500 italic">
                    CSV export requires an Advanced or higher plan.
                  </span>
                )}
              </div>
            </div>

            {csvError && (
              <div className="p-3 bg-rose-50 border border-rose-200 text-rose-700 text-xs rounded-xl flex items-start gap-2">
                <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>{csvError}</span>
              </div>
            )}

            {/* Tax Ledger Summary */}
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1">
                <span className="text-neutral-500">Gross Sales (All Methods)</span>
                <p className="text-xl font-bold font-mono text-neutral-900">
                  {formatMinorCurrency(grossSalesMinor, activeTenant.currency)}
                </p>
                <span className="text-[10px] text-neutral-400">Total settled invoice receipts</span>
              </div>

              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1">
                <span className="text-neutral-500">Restaurant {activeTenant.taxRatePercent ?? 5}% GST Collected</span>
                <p className="text-xl font-bold font-mono text-emerald-800">
                  {formatMinorCurrency(totalTaxMinor, activeTenant.currency)}
                </p>
                <span className="text-[10px] text-neutral-400">
                  {(() => {
                    const r = activeTenant.taxRatePercent ?? 5;
                    const half = r / 2;
                    return `${Number.isInteger(half) ? half : half.toFixed(2)}% CGST + ${Number.isInteger(half) ? half : half.toFixed(2)}% SGST composite`;
                  })()}
                  {activeTenant.taxGstin ? `  GSTIN ${activeTenant.taxGstin}` : ''}
                </span>
              </div>

              <div className="p-4 rounded-xl bg-neutral-50 border border-neutral-200 space-y-1">
                <span className="text-neutral-500">Net Operational Revenue</span>
                <p className="text-xl font-bold font-mono text-neutral-900">
                  {formatMinorCurrency(netSalesMinor, activeTenant.currency)}
                </p>
                <span className="text-[10px] text-neutral-400">Excluding indirect statutory taxes</span>
              </div>
            </div>

            {/* Product Mix Breakdown computed from REAL orders */}
            <div className="space-y-3 pt-4">
              <h4 className="font-bold text-xs uppercase tracking-wider text-neutral-600">
                Item Sales Ledger & Frequency
              </h4>

              {settledOrders.length === 0 ? (
                <div className="p-8 text-center text-xs text-neutral-500 bg-neutral-50 rounded-xl border border-neutral-200">
                  <p className="font-semibold text-neutral-700">Zero orders placed so far</p>
                  <p className="text-[11px] text-neutral-400 mt-0.5">
                    Every figure here comes from an actual settled order. Receipts appear as soon as bills are settled.
                  </p>
                </div>
              ) : (
                <div className="space-y-2 text-xs">
                  {settledOrders.map((order) => (
                    <div
                      key={order.id}
                      className="p-3.5 rounded-lg bg-neutral-50 border border-neutral-100 flex items-center justify-between"
                    >
                      <div>
                        <span className="font-bold font-mono text-neutral-900">{order.orderNumber}</span>
                        <span className="text-neutral-400 mx-2"></span>
                        <span className="text-neutral-600">Table {order.tableNumber || 'Takeaway'}</span>
                        <p className="text-[11px] text-neutral-500 mt-0.5">
                          {order.items.map((i) => `${i.quantity}x ${i.itemName}`).join(', ')}
                        </p>
                      </div>
                      <div className="text-right">
                        <span className="font-mono font-bold text-neutral-900 block">
                          {formatMinorCurrency(order.totalMinor, activeTenant.currency)}
                        </span>
                        <span className="text-[10px] text-neutral-500 font-mono">
                          Tax: {formatMinorCurrency(order.taxMinor, activeTenant.currency)}
                        </span>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        )}

        {/* MODAL: Add New Dish with Photo Upload */}
        {addCategoryModalOpen && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center p-4 pt-8 overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl my-8">
              <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
                <div className="flex items-center gap-2">
                  <UtensilsCrossed className="w-4 h-4 text-emerald-800" />
                  <h3 className="font-bold text-base text-neutral-900">Add Menu Category</h3>
                </div>
                <button
                  onClick={() => setAddCategoryModalOpen(false)}
                  className="text-neutral-400 hover:text-neutral-600 font-bold cursor-pointer text-sm"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
              <form
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (!newCategoryName.trim()) return;
                  setAddCategoryBusy(true);
                  setAddCategoryError(null);
                  try {
                    await api.createMenuCategory({ name: newCategoryName.trim() });
                    window.location.reload();
                  } catch (err: any) {
                    setAddCategoryError(err?.message || 'Could not create category.');
                  } finally {
                    setAddCategoryBusy(false);
                  }
                }}
                className="space-y-4 text-xs"
              >
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Category Name</label>
                  <input
                    type="text"
                    required
                    autoFocus
                    value={newCategoryName}
                    onChange={(e) => setNewCategoryName(e.target.value)}
                    placeholder="e.g. Starters, Mains, Drinks"
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm"
                  />
                </div>
                {addCategoryError && (
                  <p className="text-xs text-rose-600 text-center">{addCategoryError}</p>
                )}
                <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setAddCategoryModalOpen(false)}
                    disabled={addCategoryBusy}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addCategoryBusy || !newCategoryName.trim()}
                    className={`px-5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                      addCategoryBusy ? 'bg-emerald-500 cursor-not-allowed' : 'bg-emerald-800 hover:bg-emerald-900'
                    }`}
                  >
                    {addCategoryBusy ? 'Creating…' : 'Create Category'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {addDishModalOpen && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center p-4 pt-8 overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-xl w-full p-6 space-y-4 shadow-2xl my-8">
              <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
                <div className="flex items-center gap-2">
                  <UtensilsCrossed className="w-4 h-4 text-emerald-800" />
                  <h3 className="font-bold text-base text-neutral-900">Add Dish to Menu</h3>
                </div>
                <button
                  onClick={() => setAddDishModalOpen(false)}
                  className="text-neutral-400 hover:text-neutral-600 font-bold cursor-pointer text-sm"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleCreateDish} className="space-y-4 text-xs">
                {/* Photo Upload / Selection */}
                <ImageUploadPicker
                  label="Dish Photography (Upload local file, pick culinary preset, or enter URL)"
                  currentImageUrl={dishImageUrl}
                  onImageChange={(url) => setDishImageUrl(url)}
                  type="DISH"
                  helpText="High-quality food images increase guest order conversion by over 38%."
                />

                <div>
                  <OptionGroupBuilder groups={dishOptionGroups} onChange={setDishOptionGroups} />
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Dish Name</label>
                    <input
                      type="text"
                      required
                      value={dishName}
                      onChange={(e) => setDishName(e.target.value)}
                      placeholder="e.g. Kashmiri Rogan Josh"
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Menu Category</label>
                    <select
                      value={dishCat}
                      onChange={(e) => setDishCat(e.target.value)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() => { setNewCategoryName(''); setAddCategoryError(null); setAddCategoryModalOpen(true); }}
                      className="mt-2 text-xs font-semibold text-emerald-800 hover:underline cursor-pointer"
                    >
                      + Add new category
                    </button>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Price (₹)</label>
                  <input
                    type="number"
                    required
                    min={10}
                    max={10000}
                    value={dishPrice}
                    onChange={(e) => setDishPrice(Number(e.target.value))}
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg font-mono text-sm"
                  />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Dietary Tag</label>
                    <select
                      value={dishDiet}
                      onChange={(e) => setDishDiet(e.target.value as DietaryType)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                    >
                      <option value="VEG">Pure Veg</option>
                      <option value="NON_VEG">Non-Veg</option>
                      <option value="VEGAN">Vegan</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={dishDesc}
                    onChange={(e) => setDishDesc(e.target.value)}
                    placeholder="Slow braised in yogurt, Kashmiri red chilies and mace..."
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                  />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 cursor-pointer">
                  <input type="checkbox" checked={dishChefSpecial} onChange={(e) => setDishChefSpecial(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-800" />
                  <span>
                    <span className="block font-semibold text-neutral-800">Chef's Special ⭐</span>
                    <span className="block text-neutral-500">Show this dish first in the guest menu's "Chef's Special" horizontal row.</span>
                  </span>
                </label>

                <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setAddDishModalOpen(false)}
                    disabled={addDishSaving}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={addDishSaving}
                    className={`px-5 py-2 text-xs font-semibold text-white rounded-lg cursor-pointer ${
                      addDishSaving
                        ? 'bg-emerald-500 cursor-not-allowed'
                        : 'bg-emerald-800 hover:bg-emerald-900'
                    }`}
                  >
                    {addDishSaving ? 'Saving' : 'Save & Publish to POS'}
                  </button>
                </div>
                {addDishError && (
                  <p className="text-xs text-rose-600 mt-2 text-center">{addDishError}</p>
                )}
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Edit Dish */}
        {editDishModalOpen && editingItem && (
          <div className="fixed inset-0 bg-black/60 z-50 flex items-start justify-center p-4 pt-8 overflow-y-auto">
            <div className="bg-white rounded-2xl max-w-2xl w-full p-6 space-y-4 shadow-2xl my-8">
              <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
                <div className="flex items-center gap-2">
                  <Edit2 className="w-4 h-4 text-emerald-800" />
                  <h3 className="font-bold text-base text-neutral-900">Edit Dish & Photo</h3>
                </div>
                <button
                  onClick={() => setEditDishModalOpen(false)}
                  className="text-neutral-400 hover:text-neutral-600 font-bold cursor-pointer text-sm"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleSaveEditDish} className="space-y-4 text-xs">
                <ImageUploadPicker
                  label="Update Dish Photo"
                  currentImageUrl={editImageUrl}
                  onImageChange={(url) => setEditImageUrl(url)}
                  type="DISH"
                />

                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Dish Name</label>
                    <input
                      type="text"
                      required
                      value={editName}
                      onChange={(e) => setEditName(e.target.value)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Menu Category</label>
                    <select
                      value={editCat}
                      onChange={(e) => setEditCat(e.target.value)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                    >
                      {categories.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Price (₹)</label>
                    <input
                      type="number"
                      required
                      min={10}
                      value={editPrice}
                      onChange={(e) => setEditPrice(Number(e.target.value))}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg font-mono text-sm"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Dietary Tag</label>
                    <select
                      value={editDiet}
                      onChange={(e) => setEditDiet(e.target.value as DietaryType)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                    >
                      <option value="VEG">Pure Veg</option>
                      <option value="NON_VEG">Non-Veg</option>
                      <option value="VEGAN">Vegan</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Description</label>
                  <textarea
                    rows={2}
                    value={editDesc}
                    onChange={(e) => setEditDesc(e.target.value)}
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                  />
                </div>

                <div>
                  <OptionGroupBuilder groups={editOptionGroups} onChange={setEditOptionGroups} />
                </div>

                <label className="flex items-start gap-2.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 cursor-pointer">
                  <input type="checkbox" checked={editChefSpecial} onChange={(e) => setEditChefSpecial(e.target.checked)} className="mt-0.5 h-4 w-4 accent-emerald-800" />
                  <span>
                    <span className="block font-semibold text-neutral-800">Chef's Special ⭐</span>
                    <span className="block text-neutral-500">Show this dish first in the guest menu's "Chef's Special" horizontal row.</span>
                  </span>
                </label>

                {editDishError && (
                  <p className="text-xs text-rose-600 text-center">{editDishError}</p>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setEditDishModalOpen(false)}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer"
                  >
                    Update Dish
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* MODAL: Invite Staff */}
        {inviteModalOpen && (
          <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
            <div className="bg-white rounded-2xl max-w-md w-full p-6 space-y-4 shadow-2xl">
              <div className="flex justify-between items-center border-b border-neutral-100 pb-3">
                <h3 className="font-bold text-base text-neutral-900">Invite Staff Member</h3>
                <button
                  onClick={() => setInviteModalOpen(false)}
                  className="text-neutral-400 hover:text-neutral-600 font-bold cursor-pointer"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>

              <form onSubmit={handleInviteStaff} className="space-y-3 text-xs">
                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Full Name</label>
                  <input
                    type="text"
                    required
                    value={staffName}
                    onChange={(e) => setStaffName(e.target.value)}
                    placeholder="e.g. Rohit Sharma"
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm"
                  />
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">Email Address</label>
                  <input
                    type="email"
                    required
                    value={staffEmail}
                    onChange={(e) => setStaffEmail(e.target.value)}
                    placeholder="rohit@thehaveli.com"
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg text-sm"
                  />
                </div>

                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Phone</label>
                    <input
                      type="tel"
                      value={staffPhone}
                      onChange={(e) => setStaffPhone(e.target.value)}
                      placeholder="+91 98000 00000"
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg font-mono"
                    />
                  </div>

                  <div>
                    <label className="block font-semibold text-neutral-700 mb-1">Assigned Role</label>
                    <select
                      value={staffRole}
                      onChange={(e) => setStaffRole(e.target.value as Role)}
                      className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg"
                    >
                      <option value="CASHIER">Cashier (POS)</option>
                      <option value="KITCHEN_STAFF">Kitchen Chef (KDS)</option>
                      <option value="MANAGER">Restaurant Manager</option>
                      <option value="INVENTORY_MGR">Inventory Lead</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="block font-semibold text-neutral-700 mb-1">
                    Temporary password{' '}
                    <span className="font-normal text-neutral-500">(only for brand-new accounts)</span>
                  </label>
                  <input
                    type="text"
                    value={staffPassword}
                    onChange={(e) => setStaffPassword(e.target.value)}
                    placeholder="12+ characters"
                    minLength={12}
                    autoComplete="new-password"
                    className="w-full px-3 py-2 bg-neutral-50 border border-neutral-200 rounded-lg font-mono"
                  />
                  <p className="mt-1 text-[10px] leading-4 text-neutral-500">
                    Needed when this email has no RestaurantOS account yet. Share it with the person
                    directly  they can change it after signing in.
                  </p>
                </div>

                {inviteError && (
                  <p role="alert" className="p-2.5 bg-rose-50 border border-rose-200 text-rose-700 rounded-lg text-xs">
                    {inviteError}
                  </p>
                )}

                <div className="flex justify-end gap-2 pt-3 border-t border-neutral-100">
                  <button
                    type="button"
                    onClick={() => setInviteModalOpen(false)}
                    disabled={inviteBusy}
                    className="px-4 py-2 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={inviteBusy}
                    className="px-5 py-2 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg cursor-pointer disabled:opacity-50"
                  >
                    {inviteBusy ? 'Sending' : 'Send Invitation'}
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
