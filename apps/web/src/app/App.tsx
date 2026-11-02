import { Fragment, useEffect, useState, type CSSProperties, type ReactElement } from 'react';
import {
  ChartColumn, CreditCard, Fingerprint, Handshake, LayoutDashboard, LogOut, Menu as Menu2, NotebookPen, Package,
  ReceiptText, Settings2, Wallet, UtensilsCrossed, ChefHat, Scissors, PackageCheck, Pill, Factory, BadgePercent, Barcode, BedDouble, Bike, BookOpen, Boxes, Building, CalendarOff, DoorOpen, Hospital, Stethoscope, FileText, LifeBuoy, Target, UsersRound, ClipboardList, BookCheck, Building2, CalendarCheck, GraduationCap, HardHat, Landmark, ListTree, ShoppingBasket, Smartphone, Truck, PartyPopper, Plane, Wrench, CalendarClock, Gem, Sprout, Undo2, Hourglass, ScanBarcode, Car, Home, Shirt, Users, WifiOff, type LucideIcon, Rocket, Gamepad2, CircleParking, Baby, CarFront, Ruler, Droplets
} from 'lucide-react';
import { BrandMark, initials } from '../shared/Brand';
import { useAuth } from '../shared/auth';
import { useQueryClient } from '@tanstack/react-query';
import { useBranch } from '../shared/branch';
import { refresh, post } from '../shared/api/client';
import { startSync, useOffline } from '../shared/offline/sales';
import { startAttendanceSync } from '../shared/offline/attendance';
import { Login } from '../modules/auth/Login';
import { Signup } from '../modules/auth/Signup';
import { DebtStatement } from '../modules/auth/DebtStatement';
import { Kassa } from '../modules/shop/Kassa';
import { Dashboard } from '../modules/shop/Dashboard';
import { Products } from '../modules/shop/Products';
import { Purchase } from '../modules/shop/Purchase';
import { Debts } from '../modules/shop/Debts';
import { Reports } from '../modules/shop/Reports';
import { Sales } from '../modules/shop/Sales';
import { ROLE_LABELS } from '@biznes/schemas';
import { Hall } from '../modules/restaurant/Hall';
import { Kitchen } from '../modules/restaurant/Kitchen';
import { Services } from '../modules/services/Services';
import { Wholesale } from '../modules/wholesale/Wholesale';
import { Pharmacy } from '../modules/pharmacy/Pharmacy';
import { Production } from '../modules/production/Production';
import { EduGroups, EduStudents } from '../modules/education/Education';
import { Projects } from '../modules/projects/Projects';
import { BkCalendar, BkClients } from '../modules/bookkeeping/Bookkeeping';
import { AccAccounts, AccJournal, AccReports } from '../modules/accounting/Accounting';
import { AccAssets } from '../modules/accounting/Assets';
import { Expenses } from '../modules/shop/Expenses';
import { Promotions } from '../modules/shop/Promotions';
import { PurchaseOrders } from '../modules/shop/PurchaseOrders';
import { Labels } from '../modules/shop/Labels';
import { Quotes } from '../modules/shop/Quotes';
import { Leaves } from '../modules/staff/Leaves';
import { AccBudget } from '../modules/accounting/Budget';
import { Tickets } from '../modules/crm/Tickets';
import { MsDesk, MsMembers } from '../modules/membership/Membership';
import { Hotel } from '../modules/hotel/Hotel';
import { ClAppointments, ClPatients } from '../modules/clinic/Clinic';
import { Rental } from '../modules/rental/Rental';
import { Delivery } from '../modules/delivery/Delivery';
import { Warranty } from '../modules/warranty/Warranty';
import { Fleet } from '../modules/fleet/Fleet';
import { Events } from '../modules/events/Events';
import { Travel } from '../modules/travel/Travel';
import { Maintenance } from '../modules/maintenance/Maintenance';
import { Installment } from '../modules/installment/Installment';
import { Pawn } from '../modules/pawn/Pawn';
import { Farm } from '../modules/farm/Farm';
import { CarWash } from '../modules/carwash/CarWash';
import { Hoa } from '../modules/hoa/Hoa';
import { Laundry } from '../modules/laundry/Laundry';
import { AutoService } from '../modules/autoservice/AutoService';
import { Atelier } from '../modules/atelier/Atelier';
import { Water } from '../modules/water/Water';
import { TimeClub } from '../modules/timeclub/TimeClub';
import { Parking } from '../modules/parking/Parking';
import { Kindergarten } from '../modules/kindergarten/Kindergarten';
import { Inventory } from '../modules/shop/Inventory';
import { PurchaseReturns } from '../modules/shop/PurchaseReturns';
import { Aging } from '../modules/shop/Aging';
import { Settings } from '../modules/settings/Settings';
import { MyAttendance } from '../modules/staff/MyAttendance';
import { Staff } from '../modules/staff/Staff';
import { Crm } from '../modules/crm/Crm';
import { Billing } from '../modules/billing/Billing';
import { daysLeft, useTenant } from '../shared/tenant';
import { AdminApp } from '../modules/admin/Admin';
import { BranchPicker } from '../modules/settings/Branches';
import { GlobalSearch, Notifications } from './Topbar';
import { Onboarding, OnboardingBanner } from '../modules/onboarding/Onboarding';

// Oddiy hash-marshrutlash (TZ 4.1 dagi TanStack Router'ga keyinroq o'tiladi).
// module — do'konda yoqilgan bo'lsa ko'rinadi (tenants.modules).
// group — kompyuterdagi chap menyuda guruh nomi.
interface Route { path: string; title: string; short: string; perm: string; module?: string; group: string; icon: LucideIcon; el: ReactElement }
const ROUTES: Route[] = [
  // Restoran moduli (015): ofitsiant zaldan, oshpaz oshxonadan boshlaydi
  { path: '#/zal', title: 'Zal', short: 'Zal', perm: 'restaurant.order', module: 'restaurant', group: 'Restoran', icon: UtensilsCrossed, el: <Hall /> },
  { path: '#/oshxona', title: 'Oshxona', short: 'Oshxona', perm: 'restaurant.kitchen', module: 'restaurant', group: 'Restoran', icon: ChefHat, el: <Kitchen /> },
  // Xizmat ko'rsatish (016): usta navbatdan boshlaydi
  { path: '#/xizmat', title: 'Xizmatlar', short: 'Xizmat', perm: 'service.order', module: 'services', group: 'Xizmat', icon: Scissors, el: <Services /> },
  // Ulgurji savdo (017): agent buyurtmalardan boshlaydi
  { path: '#/ulgurji', title: 'Ulgurji', short: 'Ulgurji', perm: 'wholesale.order', module: 'wholesale', group: 'Ulgurji', icon: PackageCheck, el: <Wholesale /> },
  // Dorixona (018): analoglar, muddati, retseptlar jurnali
  { path: '#/dorixona', title: 'Dorixona', short: 'Dori', perm: 'product.read', module: 'pharmacy', group: 'Dorixona', icon: Pill, el: <Pharmacy /> },
  // Ishlab chiqarish (019)
  { path: '#/ishlab-chiqarish', title: 'Ishlab chiqarish', short: 'Sex', perm: 'production.manage', module: 'production', group: 'Ishlab chiqarish', icon: Factory, el: <Production /> },
  // O'quv markazi (020): o'qituvchi jurnaldan, kassir o'quvchilar va to'lovdan boshlaydi
  { path: '#/guruhlar', title: 'Guruhlar', short: 'Guruh', perm: 'education.teach', module: 'education', group: "O'quv markazi", icon: BookOpen, el: <EduGroups /> },
  { path: '#/oquvchilar', title: "O'quvchilar", short: "O'quvchi", perm: 'education.payment', module: 'education', group: "O'quv markazi", icon: GraduationCap, el: <EduStudents /> },
  // Loyihalar (021): prorab o'z obyektlaridan boshlaydi
  { path: '#/loyihalar', title: 'Loyihalar', short: 'Loyiha', perm: 'projects.work', module: 'projects', group: 'Loyihalar', icon: HardHat, el: <Projects /> },
  // Buxgalteriya firmasi (022): buxgalter kun ishini kalendardan boshlaydi
  { path: '#/kalendar', title: 'Hisobot kalendari', short: 'Kalendar', perm: 'bookkeeping.work', module: 'bookkeeping', group: 'Buxgalteriya', icon: CalendarCheck, el: <BkCalendar /> },
  { path: '#/korxonalar', title: 'Mijoz korxonalar', short: 'Korxona', perm: 'bookkeeping.work', module: 'bookkeeping', group: 'Buxgalteriya', icon: Building2, el: <BkClients /> },
  // A'zolik (034): qabul kirishdan boshlaydi
  { path: '#/kirish', title: 'Kirish (tashrif)', short: 'Kirish', perm: 'membership.desk', module: 'membership', group: "A'zolik", icon: DoorOpen, el: <MsDesk /> },
  { path: '#/azolar', title: "A'zolar va tariflar", short: "A'zo", perm: 'membership.desk', module: 'membership', group: "A'zolik", icon: UsersRound, el: <MsMembers /> },
  // Mehmonxona (035), klinika (036), ijara (037)
  { path: '#/mehmonxona', title: 'Mehmonxona', short: 'Xonalar', perm: 'hotel.desk', module: 'hotel', group: 'Mehmonxona', icon: BedDouble, el: <Hotel /> },
  { path: '#/navbat', title: 'Navbat (qabul)', short: 'Navbat', perm: 'clinic.desk|clinic.doctor|clinic.manage', module: 'clinic', group: 'Klinika', icon: Stethoscope, el: <ClAppointments /> },
  { path: '#/bemorlar', title: 'Bemorlar', short: 'Bemor', perm: 'clinic.desk|clinic.doctor|clinic.manage', module: 'clinic', group: 'Klinika', icon: Hospital, el: <ClPatients /> },
  { path: '#/ijara', title: 'Ijara', short: 'Ijara', perm: 'rental.manage', module: 'rental', group: 'Ijara', icon: Building, el: <Rental /> },
  // Yetkazib berish (038), IMEI va kafolat (039), transport (040)
  { path: '#/yetkazish', title: 'Yetkazib berish', short: 'Yetkazish', perm: 'delivery.manage|delivery.courier', module: 'delivery', group: 'Yetkazish', icon: Bike, el: <Delivery /> },
  { path: '#/imei', title: 'IMEI va kafolat', short: 'Kafolat', perm: 'warranty.desk|warranty.manage', module: 'warranty', group: "Do'kon", icon: Smartphone, el: <Warranty /> },
  { path: '#/transport', title: 'Transport', short: 'Reyslar', perm: 'fleet.manage|fleet.driver', module: 'fleet', group: 'Transport', icon: Truck, el: <Fleet /> },
  // To'yxona (041), turizm (042), texnik xizmat (043)
  { path: '#/toyxona', title: "To'yxona va tadbirlar", short: 'Tadbirlar', perm: 'events.manage', module: 'events', group: 'Tadbirlar', icon: PartyPopper, el: <Events /> },
  { path: '#/turlar', title: 'Turizm: turlar', short: 'Turlar', perm: 'travel.manage', module: 'travel', group: 'Turizm', icon: Plane, el: <Travel /> },
  { path: '#/servis', title: 'Texnik xizmat', short: 'Servis', perm: 'maintenance.manage|maintenance.work', module: 'maintenance', group: 'Servis', icon: Wrench, el: <Maintenance /> },
  // Muddatli to'lov (044), lombard (045), fermer (046)
  { path: '#/muddatli', title: "Muddatli to'lov", short: 'Muddatli', perm: 'installment.manage|installment.pay', module: 'installment', group: "Do'kon", icon: CalendarClock, el: <Installment /> },
  { path: '#/lombard', title: 'Lombard', short: 'Lombard', perm: 'pawn.manage', module: 'pawn', group: 'Lombard', icon: Gem, el: <Pawn /> },
  { path: '#/fermer', title: "Fermer xo'jaligi", short: 'Fermer', perm: 'farm.manage', module: 'farm', group: 'Fermer', icon: Sprout, el: <Farm /> },
  // Avtoyuvish (047), TSJ (048), kir yuvish (049)
  { path: '#/moyka', title: 'Avtoyuvish', short: 'Moyka', perm: 'carwash.desk|carwash.manage', module: 'carwash', group: 'Avtoyuvish', icon: Car, el: <CarWash /> },
  { path: '#/tsj', title: 'Uy-joy shirkati', short: 'TSJ', perm: 'hoa.manage', module: 'hoa', group: 'TSJ', icon: Home, el: <Hoa /> },
  { path: '#/kiryuvish', title: 'Kir yuvish va ximchistka', short: 'Kir yuvish', perm: 'laundry.desk|laundry.manage', module: 'laundry', group: 'Kir yuvish', icon: Shirt, el: <Laundry /> },
  // Avtoservis (062), buyurtma sexi (063), suv yetkazish (064)
  { path: '#/avtoservis', title: 'Avtoservis', short: 'STO', perm: 'autoservice.desk|autoservice.manage|autoservice.work', module: 'autoservice', group: 'Avtoservis', icon: CarFront, el: <AutoService /> },
  { path: '#/atelye', title: 'Buyurtma sexi', short: 'Atelye', perm: 'atelier.desk|atelier.manage|atelier.work', module: 'atelier', group: 'Atelye', icon: Ruler, el: <Atelier /> },
  { path: '#/suv', title: 'Suv yetkazish', short: 'Suv', perm: 'water.desk|water.manage|water.courier', module: 'water', group: 'Suv', icon: Droplets, el: <Water /> },
  // Soatlik klub (059), avtoturargoh (060), bog'cha (061)
  { path: '#/klub', title: 'Soatlik klub', short: 'Klub', perm: 'timeclub.desk|timeclub.manage', module: 'timeclub', group: 'Klub', icon: Gamepad2, el: <TimeClub /> },
  { path: '#/turargoh', title: 'Avtoturargoh', short: 'Parkovka', perm: 'parking.desk|parking.manage', module: 'parking', group: 'Turargoh', icon: CircleParking, el: <Parking /> },
  { path: '#/bogcha', title: "Bog'cha", short: "Bog'cha", perm: 'kindergarten.manage|kindergarten.pay|kindergarten.teach', module: 'kindergarten', group: "Bog'cha", icon: Baby, el: <Kindergarten /> },
  { path: '#/', title: 'Bosh sahifa', short: 'Bosh', perm: 'report.read', module: 'shop', group: "Do'kon", icon: LayoutDashboard, el: <Dashboard /> },
  { path: '#/kassa', title: 'Kassa', short: 'Kassa', perm: 'sale.create', module: 'shop', group: "Do'kon", icon: ShoppingBasket, el: <Kassa /> },
  { path: '#/davomat', title: 'Davomat', short: 'Davomat', perm: 'attendance.self', module: 'staff', group: 'Jamoa', icon: Fingerprint, el: <MyAttendance /> },
  { path: '#/crm', title: 'CRM', short: 'CRM', perm: 'crm.read', module: 'crm', group: 'Mijozlar', icon: Handshake, el: <Crm /> },
  { path: '#/murojaatlar', title: 'Murojaatlar', short: 'Murojaat', perm: 'crm.read', module: 'crm', group: 'Mijozlar', icon: LifeBuoy, el: <Tickets /> },
  { path: '#/tovarlar', title: 'Tovarlar', short: 'Tovar', perm: 'product.read', module: 'shop', group: "Do'kon", icon: Package, el: <Products /> },
  { path: '#/kirim', title: 'Kirim', short: 'Kirim', perm: 'purchase.create', module: 'shop', group: "Do'kon", icon: Truck, el: <Purchase /> },
  { path: '#/buyurtmalar', title: "Ta'minotchiga buyurtma", short: 'Buyurtma', perm: 'purchase.create', module: 'shop', group: "Do'kon", icon: ClipboardList, el: <PurchaseOrders /> },
  { path: '#/qaytarish', title: "Ta'minotchiga qaytarish", short: 'Qaytarish', perm: 'purchase.create', module: 'shop', group: "Do'kon", icon: Undo2, el: <PurchaseReturns /> },
  { path: '#/inventarizatsiya', title: 'Inventarizatsiya', short: 'Sanoq', perm: 'product.write', module: 'shop', group: "Do'kon", icon: ScanBarcode, el: <Inventory /> },
  { path: '#/yorliqlar', title: 'Yorliqlar (shtrix-kod)', short: 'Yorliq', perm: 'product.read', module: 'shop', group: "Do'kon", icon: Barcode, el: <Labels /> },
  { path: '#/takliflar', title: 'Tijorat takliflari', short: 'Taklif', perm: 'quote.manage', module: 'shop', group: "Do'kon", icon: FileText, el: <Quotes /> },
  { path: '#/qarzlar', title: 'Qarzlar', short: 'Qarz', perm: 'debt.read', module: 'shop', group: "Do'kon", icon: NotebookPen, el: <Debts /> },
  { path: '#/qarz-muddati', title: 'Qarzlar muddati', short: 'Muddat', perm: 'debt.read', module: 'shop', group: "Do'kon", icon: Hourglass, el: <Aging /> },
  { path: '#/hisobot', title: 'Hisobotlar', short: 'Hisobot', perm: 'report.read', module: 'shop', group: "Do'kon", icon: ChartColumn, el: <Reports /> },
  { path: '#/sotuvlar', title: 'Sotuvlar', short: 'Sotuv', perm: 'sale.create', module: 'shop', group: "Do'kon", icon: ReceiptText, el: <Sales /> },
  { path: '#/xarajatlar', title: 'Xarajatlar', short: 'Xarajat', perm: 'expense.create', module: 'shop', group: "Do'kon", icon: Wallet, el: <Expenses /> },
  { path: '#/aksiyalar', title: 'Aksiyalar va bonus', short: 'Aksiya', perm: 'promo.manage', module: 'shop', group: "Do'kon", icon: BadgePercent, el: <Promotions /> },
  { path: '#/xodimlar', title: 'Xodimlar', short: 'Xodim', perm: 'staff.read', module: 'staff', group: 'Jamoa', icon: Users, el: <Staff /> },
  { path: '#/tatillar', title: "Ta'tillar", short: "Ta'til", perm: 'attendance.self', module: 'staff', group: 'Jamoa', icon: CalendarOff, el: <Leaves /> },
  // Moliya-buxgalteriya (023)
  { path: '#/moliya', title: 'Moliyaviy hisobotlar', short: 'Moliya', perm: 'accounting.read', module: 'accounting', group: 'Moliya', icon: Landmark, el: <AccReports /> },
  { path: '#/jurnal', title: 'Provodkalar jurnali', short: 'Jurnal', perm: 'accounting.read', module: 'accounting', group: 'Moliya', icon: BookCheck, el: <AccJournal /> },
  { path: '#/hisoblar', title: 'Hisoblar rejasi', short: 'Hisoblar', perm: 'accounting.read', module: 'accounting', group: 'Moliya', icon: ListTree, el: <AccAccounts /> },
  { path: '#/vositalar', title: 'Asosiy vositalar', short: 'Vositalar', perm: 'accounting.read', module: 'accounting', group: 'Moliya', icon: Boxes, el: <AccAssets /> },
  { path: '#/byudjet', title: 'Byudjet', short: 'Byudjet', perm: 'accounting.read', module: 'accounting', group: 'Moliya', icon: Target, el: <AccBudget /> },
  { path: '#/boshlash', title: "Yo'riqnoma", short: "Yo'riqnoma", perm: 'tenant.manage', group: 'Boshqaruv', icon: Rocket, el: <Onboarding /> },
  { path: '#/obuna', title: 'Obuna', short: 'Obuna', perm: 'billing.manage', group: 'Boshqaruv', icon: CreditCard, el: <Billing /> },
  { path: '#/sozlamalar', title: 'Sozlamalar', short: 'Sozlama', perm: '', group: 'Boshqaruv', icon: Settings2, el: <Settings /> },
];
const GROUP_ORDER = ['Restoran', 'Xizmat', 'Ulgurji', 'Dorixona', 'Ishlab chiqarish', "O'quv markazi", 'Loyihalar', 'Buxgalteriya', "A'zolik", 'Mehmonxona', 'Klinika', 'Ijara', 'Yetkazish', 'Transport', 'Tadbirlar', 'Turizm', 'Servis', 'Lombard', 'Fermer', 'Avtoyuvish', 'TSJ', 'Kir yuvish', 'Avtoservis', 'Atelye', 'Suv', 'Klub', 'Turargoh', "Bog'cha", "Do'kon", 'Moliya', 'Mijozlar', 'Jamoa', 'Boshqaruv'];
const ROLE_NAMES: Record<string, string> = ROLE_LABELS;
const MOBILE_SLOTS = 4;   // telefonda pastki menyuda 4 ta bo'lim + "Menyu"

function useHash() {
  const [h, setH] = useState(location.hash || '#/');
  useEffect(() => {
    const on = () => setH(location.hash || '#/');
    window.addEventListener('hashchange', on);
    return () => window.removeEventListener('hashchange', on);
  }, []);
  return h;
}

export function App() {
  const { token, user, offline, can, clear } = useAuth();
  const queryClient = useQueryClient();
  const [booting, setBooting] = useState(true);
  const [online, setOnline] = useState(navigator.onLine);
  const pending = useOffline((s) => s.pending);
  const fullHash = useHash();
  const hash = fullHash.split('?')[0]!;   // "#/crm?contact=…" → "#/crm"

  const tenant = useTenant(Boolean(token));
  useEffect(() => { void refresh().finally(() => setBooting(false)); }, []);
  useEffect(() => { if (user) startSync(); }, [user]);
  // Oflayn rejimda har 30 soniyada sessiyani tiklashga urinish (server qaytgan bo'lishi mumkin)
  useEffect(() => {
    if (!offline) return;
    const id = setInterval(() => { if (navigator.onLine) void refresh(); }, 30_000);
    return () => clearInterval(id);
  }, [offline]);
  useEffect(() => { if (token && tenant.data?.modules.includes('staff')) startAttendanceSync(); }, [token, tenant.data]);
  useEffect(() => {
    // Internet qaytdi: oflayn profil bilan ishlayotgan bo'lsa — haqiqiy sessiyani tiklash
    const on = () => { setOnline(navigator.onLine); if (navigator.onLine && useAuth.getState().offline) void refresh(); };
    window.addEventListener('online', on); window.addEventListener('offline', on);
    return () => { window.removeEventListener('online', on); window.removeEventListener('offline', on); };
  }, []);

  // Super-admin paneli: /#/admin (alohida kalit bilan, do'kon kirishisiz)
  if (hash.startsWith('#/admin')) return <AdminApp />;
  // Mijozning qarz holati (056): kirishsiz, eslatmadagi havola bilan
  if (hash.startsWith('#/qarz/')) return <DebtStatement token={hash.slice('#/qarz/'.length).split('?')[0]!} />;
  if (booting) return <div className="content"><div className="skeleton" /></div>;
  // Mijozning o'zi ro'yxatdan o'tishi (050)
  if (!user && hash.startsWith('#/royxat')) return <Signup />;
  if (!user) return <Login />;

  // Modullar yuklanmaguncha faqat ruxsat bo'yicha (oflaynda ham menyu ishlasin)
  const modules = tenant.data?.modules;
  // perm: bitta ruxsat yoki 'a|b' — ulardan biri yetarli
  const allowed = ROUTES.filter((r) => (!r.perm || r.perm.split('|').some((p) => can(p))) && (!r.module || !modules || modules.includes(r.module))
    // Boshqaruvchi davomatni "Xodimlar → Bugun" da belgilaydi; "Davomat" — xodimning o'z ekrani
    && !(r.path === '#/davomat' && can('staff.read')));
  const many = allowed.length > MOBILE_SLOTS + 1;
  const route = hash === '#/menyu' && many ? null : allowed.find((r) => r.path === hash) ?? allowed[0];
  const left = daysLeft(tenant.data?.subscription_until ?? null);

  // Chiqishda kesh va filial tanlovi tozalanadi: keyingi foydalanuvchi (boshqa do'kon ham) oldingi ma'lumotni ko'rmasin
  const logout = async () => { await post('/v1/auth/logout', {}).catch(() => {}); clear(); queryClient.clear(); useBranch.getState().set(''); };
  // Chap menyu: guruhlar bo'yicha; telefonda — birinchi 4 ta + "Menyu"
  const desktopOrder = GROUP_ORDER.flatMap((g) => allowed.filter((r) => r.group === g));
  const mobileFirst = allowed.slice(0, MOBILE_SLOTS);

  return (
    <div className="shell">
      <header className="topbar">
        <h1>{route?.title ?? 'Menyu'}</h1>
        {!online && <span className="netdot" role="status" aria-label="Internet yo'q" title="Internet yo'q" />}
        <GlobalSearch pages={allowed.map((r) => ({ path: r.path, title: r.title, icon: r.icon }))} />
        <BranchPicker />
        <Notifications />
      </header>
      <main className="content">
        {(!online || offline) && <div className="banner" role="status"><WifiOff size={18} aria-hidden />{online ? "Server bilan aloqa yo'q (oflayn rejim)." : "Internet yo'q."} Sotuvlar saqlanadi va ulanish tiklanganda yuboriladi{pending ? ` (${pending} ta kutmoqda)` : ''}.</div>}
        {tenant.data?.status === 'readonly' && (
          <div className="banner banner-bad" role="alert">Obuna muddati tugagan: faqat ko'rish mumkin. {can('billing.manage') ? <a href="#/obuna">To'lash</a> : "Do'kon egasiga ayting."}</div>
        )}
        {tenant.data?.status === 'active' && left !== null && left <= 3 && can('billing.manage') && (
          <div className="banner" role="status">{left >= 0 ? `Obuna ${left} kundan keyin tugaydi.` : `Obuna ${-left} kun oldin tugagan: ${7 + left} kundan keyin faqat ko'rish rejimi.`} <a href="#/obuna">Uzaytirish</a></div>
        )}
        {online && !offline && can('tenant.manage') && hash !== '#/boshlash' && <OnboardingBanner />}
        {route ? <Fragment key={fullHash}>{route.el}</Fragment> : many && hash === '#/menyu'
          ? <Menu routes={allowed} name={user.name} role={ROLE_NAMES[user.role] ?? user.role} onLogout={logout} />
          : <p>Sizga ochiq bo'lim yo'q.</p>}
      </main>
      <nav className="bottomnav" aria-label="Asosiy menyu">
        <div className="nav-brand"><BrandMark size={34} /><div><b>Biznes</b><small>{tenant.data?.name ?? ''}</small></div></div>
        {desktopOrder.map((r, i) => {
          const Icon = r.icon;
          const showGroup = i === 0 || desktopOrder[i - 1]!.group !== r.group;
          const extra = many && !mobileFirst.includes(r);
          return (
            <Fragment key={r.path}>
              {showGroup && i > 0 && <span className="nav-group" aria-hidden>{r.group}</span>}
              <a href={r.path} className={extra ? 'nav-extra' : undefined} style={{ '--o': !many ? allowed.indexOf(r) : extra ? 99 : mobileFirst.indexOf(r) } as CSSProperties}
                aria-current={route?.path === r.path ? 'page' : undefined}>
                <span className="ico"><Icon size={21} strokeWidth={1.9} aria-hidden /></span>
                <span className="only-mobile">{r.short}</span><span className="nav-full">{r.title}</span>
              </a>
            </Fragment>
          );
        })}
        {many && (
          <a href="#/menyu" className="nav-more" style={{ '--o': MOBILE_SLOTS } as CSSProperties} aria-current={!route ? 'page' : undefined}>
            <span className="ico"><Menu2 size={21} strokeWidth={1.9} aria-hidden /></span><span>Menyu</span>
          </a>
        )}
        <div className="nav-user">
          <span className="avatar" aria-hidden>{initials(user.name)}</span>
          <span className="who">{user.name}<small>{ROLE_NAMES[user.role] ?? user.role}</small></span>
          <button className="btn btn-ghost btn-icon" onClick={() => void logout()} aria-label="Chiqish" title="Chiqish"><LogOut size={19} /></button>
        </div>
      </nav>
    </div>
  );
}

// Telefonda pastki menyuga sig'magan bo'limlar + foydalanuvchi va chiqish
function Menu({ routes, name, role, onLogout }: { routes: Route[]; name: string; role: string; onLogout: () => void }) {
  return (
    <>
      <div className="menu-grid">
        {routes.map((r) => {
          const Icon = r.icon;
          return <a key={r.path} href={r.path}><Icon size={24} strokeWidth={1.8} aria-hidden />{r.title}</a>;
        })}
      </div>
      <div className="menu-me">
        <span className="avatar" aria-hidden>{initials(name)}</span>
        <span className="who">{name}<br /><small className="muted">{role}</small></span>
        <button className="btn" onClick={onLogout}><LogOut size={18} aria-hidden />Chiqish</button>
      </div>
    </>
  );
}
