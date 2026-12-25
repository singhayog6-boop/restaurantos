/**
 * Screen 5: Guided Restaurant Onboarding
 * Hands-on setup wizard for newly provisioned restaurants.
 */

import React, { useEffect, useState } from 'react';
import { useStore } from '../../lib/store';
import { api } from '../../lib/api';
import { QRCodeImage } from '../common/QRCode';
import {
  QrCode,
  UtensilsCrossed,
  Settings2,
  LayoutGrid,
  ArrowRight,
  ArrowLeft,
  Plus,
  Trash2,
  Copy,
  Check,
} from 'lucide-react';
import { DietaryType } from '../../types';

export function OnboardingWizard() {
  const {
    activeTenant,
    tables,
    menuItems,
    categories,
    setCurrentScreen,
    addTable,
    deleteTable,
    addMenuItem,
    updateTenantTaxSettings,
  } = useStore();

  const [activeStep, setActiveStep] = useState<number>(1);
  const [gstin, setGstin] = useState<string>(activeTenant.taxGstin || '07AAAAA0000A1Z5');
  // Effective GST rate as the server will apply it (tenant override or platform default).
  const [gstRate, setGstRate] = useState<number>(activeTenant.taxRatePercent ?? 5);
  const [currencySymbol, setCurrencySymbol] = useState<string>(activeTenant.currency === 'USD' ? '$' : '₹');
  const [savingStep1, setSavingStep1] = useState<boolean>(false);
  const [step1Msg, setStep1Msg] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null);

  // The stored value can differ from the tenant record (platform default), so read the live one.
  useEffect(() => {
    let alive = true;
    api
      .getTaxSettings()
      .then((r) => {
        if (alive) setGstRate(r.taxRatePercent);
      })
      .catch(() => {
        /* keep the locally initialized rate; saving will surface any server error */
      });
    return () => {
      alive = false;
    };
  }, []);

  // New Table Form
  const [newTableNumber, setNewTableNumber] = useState('');
  const [newTableSection, setNewTableSection] = useState('Main Hall');
  const [newTableSeats, setNewTableSeats] = useState(4);
  const [showAddTable, setShowAddTable] = useState(false);
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);

  // Absolute base of the running app (works for the local EXE on :3000 and any deployed host).
  const appOrigin = typeof window !== 'undefined' ? window.location.origin : '';
  const menuUrl = `${appOrigin}/m/${activeTenant.slug}`;
  const qrUrlFor = (tableNumber?: string) =>
    tableNumber ? `${menuUrl}?table=${encodeURIComponent(tableNumber)}` : menuUrl;

  const copyUrl = (url: string) => {
    navigator.clipboard?.writeText(url);
    setCopiedUrl(url);
    setTimeout(() => setCopiedUrl(null), 2000);
  };

  // New Menu Item Form
  const [newDishName, setNewDishName] = useState('');
  const [newDishPrice, setNewDishPrice] = useState(350);
  const [newDishCategory] = useState(categories[0]?.id || 'cat_starters');
  const [newDishDiet, setNewDishDiet] = useState<DietaryType>('VEG');
  const [showAddDish, setShowAddDish] = useState(false);

  const handleSaveStep1 = async () => {
    if (savingStep1) return;
    setSavingStep1(true);
    setStep1Msg(null);

    const profile = await updateTenantTaxSettings(gstin, currencySymbol === '$' ? 'USD' : 'INR');
    if (!profile.ok) {
      setStep1Msg({ kind: 'err', text: profile.error });
      setSavingStep1(false);
      return;
    }

    try {
      await api.updateTaxSettings({ taxRatePercent: gstRate });
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Could not save the GST rate';
      setStep1Msg({ kind: 'err', text: `${msg}. GSTIN and currency were saved; fix the rate and try again.` });
      setSavingStep1(false);
      return;
    }

    setStep1Msg({
      kind: 'ok',
      text: `Saved on the server — GSTIN, currency, and a ${gstRate}% GST rate now apply to new orders.`,
    });
    setSavingStep1(false);
    setActiveStep(2);
  };

  const handleAddTableSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTableNumber.trim()) return;
    addTable({
      tableNumber: newTableNumber.trim(),
      section: newTableSection,
      seatingCapacity: newTableSeats,
      status: 'AVAILABLE',
    });
    setNewTableNumber('');
    setShowAddTable(false);
  };

  const handleAddDishSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newDishName.trim()) return;
    addMenuItem({
      name: newDishName.trim(),
      categoryId: newDishCategory,
      description: 'Signature kitchen preparation crafted with authentic spices.',
      priceMinor: Math.round(newDishPrice * 100),
      dietaryType: newDishDiet,
      isAvailable: true,
      tags: ['Chef Special'],
    }).catch(() => {
      /* store already recorded the error in opsError */
    });
    setNewDishName('');
    setShowAddDish(false);
  };

  return (
    <div className="min-h-screen bg-canvas py-12 px-6">
      <div className="max-w-4xl mx-auto space-y-8">
        {/* Header */}
        <div className="space-y-2">
          <div className="inline-flex items-center gap-2 text-xs font-semibold tracking-wider text-emerald-800 uppercase">
            <span>Workspace Provisioned</span>
            <span aria-hidden="true">·</span>
            <span>Structured Onboarding Flow</span>
          </div>
          <h1 className="text-3xl font-bold tracking-tight text-neutral-900">
            Welcome to {activeTenant.name}
          </h1>
          <p className="text-sm text-neutral-600">
            Complete this 4-step launch wizard to configure your tax profiles, dining tables, and QR menus with zero placeholder data.
          </p>
        </div>

        {/* Step Navigation Pill Tabs */}
        <div className="grid grid-cols-4 gap-3 bg-white p-2 rounded-xl border border-neutral-200 shadow-sm text-xs">
          {[
            { id: 1, label: '1. Tax & Currencies', icon: <Settings2 className="w-4 h-4" /> },
            { id: 2, label: '2. Floor & Tables', icon: <LayoutGrid className="w-4 h-4" /> },
            { id: 3, label: '3. Menu Catalog', icon: <UtensilsCrossed className="w-4 h-4" /> },
            { id: 4, label: '4. QR Launch', icon: <QrCode className="w-4 h-4" /> },
          ].map((tab) => (
            <button
              key={tab.id}
              onClick={() => setActiveStep(tab.id)}
              className={`flex items-center gap-2 px-3 py-2.5 rounded-lg font-medium transition-colors cursor-pointer ${
                activeStep === tab.id
                  ? 'bg-emerald-800 text-white shadow-sm'
                  : 'text-neutral-600 hover:text-neutral-900 hover:bg-neutral-50'
              }`}
            >
              {tab.icon}
              <span className="truncate">{tab.label}</span>
            </button>
          ))}
        </div>

        {/* Step 1: Tax & Currency */}
        {activeStep === 1 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <h2 className="text-lg font-bold text-neutral-900">Statutory Tax & Currency Settings</h2>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
              <div>
                <label className="block font-semibold text-neutral-700 mb-1.5">
                  GSTIN / Tax ID Number
                </label>
                <input
                  type="text"
                  value={gstin}
                  onChange={(e) => setGstin(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-lg font-mono focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1.5">
                  Operating Currency Symbol
                </label>
                <input
                  type="text"
                  value={currencySymbol}
                  onChange={(e) => setCurrencySymbol(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-lg font-mono focus:ring-2 focus:ring-emerald-700 focus:outline-none"
                />
              </div>
              <div>
                <label className="block font-semibold text-neutral-700 mb-1.5">
                  Food &amp; Beverage GST Rate (%)
                </label>
                <select
                  value={String(gstRate)}
                  onChange={(e) => setGstRate(Number(e.target.value))}
                  className="w-full px-3.5 py-2.5 bg-neutral-50 border border-neutral-200 rounded-lg"
                >
                  <option value="0">0% (Tax Exempt)</option>
                  <option value="5">5% (Composite Restaurant Standard)</option>
                  <option value="12">12% (Standard Restaurant Rate)</option>
                  <option value="18">18% (Air Conditioned with Liquor)</option>
                  {!([0, 5, 12, 18].includes(gstRate)) && (
                    <option value={String(gstRate)}>{gstRate}% (Current saved rate)</option>
                  )}
                </select>
                <p className="mt-1.5 text-[11px] text-neutral-500">
                  This is the live rate on the server; it is saved when you continue.
                </p>
              </div>
              <div className="md:col-span-2 p-3 rounded-lg bg-neutral-50 border border-neutral-200 text-[11px] text-neutral-500 leading-relaxed">
                Service charge is not part of RestaurantOS&apos;s tax configuration — orders carry GST only,
                at the rate selected above. Add any discretionary charge as a menu item if you collect one.
              </div>
            </div>

            {step1Msg && (
              <div
                role="status"
                className={`p-3 text-xs rounded-xl border ${
                  step1Msg.kind === 'ok'
                    ? 'bg-emerald-50 border-emerald-200 text-emerald-800'
                    : 'bg-rose-50 border-rose-200 text-rose-700'
                }`}
              >
                {step1Msg.text}
              </div>
            )}

            <div className="flex justify-end pt-4">
              <button
                onClick={handleSaveStep1}
                disabled={savingStep1}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm disabled:opacity-60 disabled:cursor-wait"
              >
                <span>{savingStep1 ? 'Saving…' : 'Save & Continue'}</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 2: Dining Tables */}
        {activeStep === 2 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-neutral-900">Dining Floor & Table Layout</h2>
                <p className="text-xs text-neutral-500">Configure your physical seating zones and table numbers.</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-neutral-600 bg-neutral-100 px-3 py-1 rounded">
                  {tables.length} Configured Tables
                </span>
                <button
                  onClick={() => setShowAddTable(!showAddTable)}
                  className="px-3 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Table</span>
                </button>
              </div>
            </div>

            {showAddTable && (
              <form onSubmit={handleAddTableSubmit} className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl space-y-3">
                <h3 className="text-xs font-bold text-emerald-900">Add New Dining Table</h3>
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Table Label / Number</label>
                    <input
                      type="text"
                      placeholder="e.g. T9 or Bar 1"
                      value={newTableNumber}
                      onChange={(e) => setNewTableNumber(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Floor Section</label>
                    <select
                      value={newTableSection}
                      onChange={(e) => setNewTableSection(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    >
                      <option value="Main Hall">Main Hall</option>
                      <option value="Courtyard">Courtyard</option>
                      <option value="Terrace">Terrace</option>
                      <option value="Private Dining">Private Dining</option>
                      <option value="Bar">Bar Lounge</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Seating Capacity</label>
                    <input
                      type="number"
                      min={1}
                      max={20}
                      value={newTableSeats}
                      onChange={(e) => setNewTableSeats(Number(e.target.value))}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg font-mono"
                    />
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddTable(false)}
                    className="px-3 py-1 text-xs text-neutral-600 hover:text-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg shadow-xs"
                  >
                    Save Table
                  </button>
                </div>
              </form>
            )}

            {tables.length === 0 ? (
              <div className="p-8 text-center bg-neutral-50 rounded-xl border border-dashed border-neutral-300 text-xs text-neutral-500">
                No tables configured yet. Click &quot;Add Table&quot; above to add your first physical table.
              </div>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                {tables.map((tbl) => (
                  <div
                    key={tbl.id}
                    className="p-3.5 rounded-xl border border-neutral-200 bg-neutral-50 flex flex-col justify-between group hover:border-emerald-300 transition-colors"
                  >
                    <div className="flex justify-between items-center mb-2">
                      <span className="font-bold font-mono text-sm text-neutral-900">{tbl.tableNumber}</span>
                      <button
                        onClick={() => deleteTable(tbl.id)}
                        className="text-neutral-400 hover:text-rose-600 opacity-0 group-hover:opacity-100 transition-opacity p-0.5 cursor-pointer"
                        title="Delete table"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <div className="flex justify-between items-center text-[11px] text-neutral-600">
                      <span>{tbl.section}</span>
                      <span className="font-mono text-[10px] text-neutral-500">{tbl.seatingCapacity} seats</span>
                    </div>
                  </div>
                ))}
              </div>
            )}

            <div className="flex justify-end pt-4">
              <button
                onClick={() => setActiveStep(3)}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <span>Confirm Tables & Continue</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 3: Menu Catalog */}
        {activeStep === 3 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h2 className="text-lg font-bold text-neutral-900">Menu Catalog & Dish Pricing</h2>
                <p className="text-xs text-neutral-500">Add dishes, set pricing, and configure dietary markers.</p>
              </div>
              <div className="flex items-center gap-3">
                <span className="text-xs font-mono text-emerald-800 bg-emerald-50 px-3 py-1 rounded">
                  {menuItems.length} Dishes Published
                </span>
                <button
                  onClick={() => setShowAddDish(!showAddDish)}
                  className="px-3 py-1 text-xs font-semibold text-emerald-800 bg-emerald-50 hover:bg-emerald-100 rounded-lg transition-colors flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Dish</span>
                </button>
              </div>
            </div>

            {showAddDish && (
              <form onSubmit={handleAddDishSubmit} className="p-4 bg-emerald-50/60 border border-emerald-200 rounded-xl space-y-3">
                <h3 className="text-xs font-bold text-emerald-900">Add Menu Item</h3>
                <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 text-xs">
                  <div className="sm:col-span-2">
                    <label className="block text-neutral-600 font-medium mb-1">Dish Name</label>
                    <input
                      type="text"
                      placeholder="e.g. Crispy Lotus Stem Honey Chili"
                      value={newDishName}
                      onChange={(e) => setNewDishName(e.target.value)}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Price (₹)</label>
                    <input
                      type="number"
                      min={10}
                      value={newDishPrice}
                      onChange={(e) => setNewDishPrice(Number(e.target.value))}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg font-mono"
                      required
                    />
                  </div>
                  <div>
                    <label className="block text-neutral-600 font-medium mb-1">Dietary</label>
                    <select
                      value={newDishDiet}
                      onChange={(e) => setNewDishDiet(e.target.value as DietaryType)}
                      className="w-full px-3 py-1.5 bg-white border border-neutral-200 rounded-lg"
                    >
                      <option value="VEG">Vegetarian</option>
                      <option value="NON_VEG">Non-Vegetarian</option>
                      <option value="VEGAN">Vegan</option>
                    </select>
                  </div>
                </div>
                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setShowAddDish(false)}
                    className="px-3 py-1 text-xs text-neutral-600 hover:text-neutral-800"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    className="px-4 py-1.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg shadow-xs"
                  >
                    Publish Dish
                  </button>
                </div>
              </form>
            )}

            <div className="space-y-2.5">
              {menuItems.slice(0, 6).map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between p-3.5 rounded-xl border border-neutral-100 bg-neutral-50 text-xs"
                >
                  <div className="flex items-center gap-3">
                    <span
                      className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                        item.dietaryType === 'VEG' ? 'bg-emerald-600' : 'bg-rose-600'
                      }`}
                      title={item.dietaryType}
                    />
                    <div>
                      <span className="font-bold text-neutral-900">{item.name}</span>
                      <span className="text-neutral-500 ml-2">· {item.dietaryType}</span>
                      <p className="text-[11px] text-neutral-500 line-clamp-1">{item.description}</p>
                    </div>
                  </div>
                  <span className="font-mono font-bold text-neutral-900">
                    ₹{(item.priceMinor / 100).toFixed(2)}
                  </span>
                </div>
              ))}
            </div>

            <div className="flex justify-end pt-4">
              <button
                onClick={() => setActiveStep(4)}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-1.5 cursor-pointer shadow-sm"
              >
                <span>Continue to QR Setup</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* Step 4: QR Menu Launch */}
        {activeStep === 4 && (
          <div className="bg-white rounded-2xl border border-neutral-200 p-8 shadow-sm space-y-6">
            <div className="flex items-center justify-between">
              <button
                onClick={() => setActiveStep(3)}
                className="flex items-center gap-1.5 text-xs font-semibold text-neutral-600 hover:text-neutral-900 cursor-pointer"
              >
                <ArrowLeft className="w-4 h-4" />
                <span>Back</span>
              </button>
              <span className="text-[11px] font-mono text-neutral-400">Step 4 / 4</span>
            </div>

            <div>
              <h2 className="text-lg font-bold text-neutral-900">Your contactless QR menu is live</h2>
              <p className="text-xs text-neutral-600 mt-1">
                Print the master code for your entrance, or a table-specific code for each standee — guests scan, browse, and order from their own table.
              </p>
            </div>

            {/* Master menu QR */}
            <div className="p-5 rounded-xl bg-neutral-50 border border-neutral-200 flex flex-col sm:flex-row items-center gap-6">
              <QRCodeImage value={menuUrl} size={168} alt="Master menu QR" downloadable downloadName={`${activeTenant.slug}-menu.png`} />
              <div className="space-y-2 text-xs flex-1">
                <span className="text-neutral-500 block">Master menu link (any table)</span>
                <button
                  onClick={() => copyUrl(menuUrl)}
                  className="font-mono font-bold text-emerald-800 hover:underline flex items-center gap-1.5 text-sm break-all cursor-pointer text-left"
                >
                  <span>{menuUrl}</span>
                  {copiedUrl === menuUrl ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5 shrink-0" />}
                </button>
                <p className="text-neutral-600 leading-relaxed">
                  • Live out-of-stock sync with POS<br />
                  • Guests order straight to your kitchen display<br />
                  • Print-ready PNG download
                </p>
              </div>
            </div>

            {/* Per-table QR codes */}
            {tables.length > 0 ? (
              <div className="space-y-3">
                <h3 className="text-sm font-bold text-neutral-900">Table-specific QR codes</h3>
                <p className="text-[11px] text-neutral-500">
                  Each code embeds its table number, so the guest's order lands on the right table automatically.
                </p>
                <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-4">
                  {tables.map((t) => (
                    <div key={t.id} className="p-3 bg-neutral-50 rounded-xl border border-neutral-200 flex flex-col items-center gap-2">
                      <span className="font-mono font-bold text-xs text-neutral-900">Table {t.tableNumber}</span>
                      <QRCodeImage
                        value={qrUrlFor(t.tableNumber)}
                        size={128}
                        alt={`QR for table ${t.tableNumber}`}
                        downloadable
                        downloadName={`${activeTenant.slug}-table-${t.tableNumber}.png`}
                      />
                    </div>
                  ))}
                </div>
              </div>
            ) : (
              <div className="p-4 rounded-xl bg-amber-50 border border-amber-200 text-xs text-amber-900">
                No tables configured yet. Add tables in Step 3 to generate table-specific QR codes.
              </div>
            )}

            <div className="flex items-center justify-between pt-4 border-t border-neutral-100">
              <button
                onClick={() => setCurrentScreen('customer_qr')}
                className="px-4 py-2.5 text-xs font-semibold text-neutral-700 bg-neutral-100 hover:bg-neutral-200 rounded-lg transition-colors cursor-pointer"
              >
                Preview Guest Menu
              </button>

              <button
                onClick={() => setCurrentScreen('pos')}
                className="px-6 py-2.5 text-xs font-semibold text-white bg-emerald-800 hover:bg-emerald-900 rounded-lg transition-colors flex items-center gap-2 cursor-pointer shadow-sm"
              >
                <span>Launch POS Terminal</span>
                <ArrowRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
