import { lazy, ReactElement, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import Layout from './components/Layout';
import { Toaster } from './components/Toast';

// Tách nhỏ từng trang (Route-level code splitting) để lần mở app đầu tiên tải cực nhẹ & hiện giao diện tức thì
const Login = lazy(() => import('./pages/Login'));
const Download = lazy(() => import('./pages/Download'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Tables = lazy(() => import('./pages/Tables'));
const Pos = lazy(() => import('./pages/Pos'));
const Orders = lazy(() => import('./pages/Orders'));
const Finance = lazy(() => import('./pages/Finance'));
const EInvoice = lazy(() => import('./pages/EInvoice'));
const Products = lazy(() => import('./pages/Products'));
const Categories = lazy(() => import('./pages/Categories'));
const Inventory = lazy(() => import('./pages/Inventory'));
const PurchaseOrders = lazy(() => import('./pages/PurchaseOrders'));
const Suppliers = lazy(() => import('./pages/Suppliers'));
const Customers = lazy(() => import('./pages/Customers'));
const Debts = lazy(() => import('./pages/Debts'));
const Promotions = lazy(() => import('./pages/Promotions'));
const Shifts = lazy(() => import('./pages/Shifts'));
const Reports = lazy(() => import('./pages/Reports'));
const BankAccounts = lazy(() => import('./pages/BankAccounts'));
const Users = lazy(() => import('./pages/Users'));
const Stores = lazy(() => import('./pages/Stores'));
const Settings = lazy(() => import('./pages/Settings'));

function PageSkeleton() {
  return (
    <div className="flex min-h-[45vh] flex-col items-center justify-center gap-3 p-6">
      <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-brand-200 border-t-brand-600" />
      <div className="text-xs font-medium text-slate-500">Đang tải...</div>
    </div>
  );
}

function Private({ children }: { children: ReactElement }) {
  const token = useAuth((s) => s.accessToken);
  return token ? children : <Navigate to="/login" replace />;
}

function ManagerOnly({ children }: { children: ReactElement }) {
  const role = useAuth((s) => s.user?.role);
  return role === 'OWNER' || role === 'MANAGER' ? children : <Navigate to="/dashboard" replace />;
}

export default function App() {
  return (
    <>
      <Toaster />
      <Suspense fallback={<PageSkeleton />}>
        <Routes>
          <Route path="/login" element={<Login />} />
          <Route path="/download" element={<Download />} />
          <Route element={<Private><Layout /></Private>}>
            <Route path="/" element={<Dashboard />} />
            <Route path="/dashboard" element={<Dashboard />} />
            <Route path="/tables" element={<Tables />} />
            <Route path="/pos" element={<Pos />} />
            <Route path="/orders" element={<Orders />} />
            <Route path="/finance" element={<ManagerOnly><Finance /></ManagerOnly>} />
            <Route path="/einvoice" element={<ManagerOnly><EInvoice /></ManagerOnly>} />
            <Route path="/products" element={<ManagerOnly><Products /></ManagerOnly>} />
            <Route path="/categories" element={<ManagerOnly><Categories /></ManagerOnly>} />
            <Route path="/inventory" element={<ManagerOnly><Inventory /></ManagerOnly>} />
            <Route path="/purchase-orders" element={<ManagerOnly><PurchaseOrders /></ManagerOnly>} />
            <Route path="/suppliers" element={<ManagerOnly><Suppliers /></ManagerOnly>} />
            <Route path="/customers" element={<ManagerOnly><Customers /></ManagerOnly>} />
            <Route path="/debts" element={<ManagerOnly><Debts /></ManagerOnly>} />
            <Route path="/promotions" element={<ManagerOnly><Promotions /></ManagerOnly>} />
            <Route path="/shifts" element={<ManagerOnly><Shifts /></ManagerOnly>} />
            <Route path="/reports" element={<ManagerOnly><Reports /></ManagerOnly>} />
            <Route path="/bank-accounts" element={<ManagerOnly><BankAccounts /></ManagerOnly>} />
            <Route path="/users" element={<ManagerOnly><Users /></ManagerOnly>} />
            <Route path="/stores" element={<ManagerOnly><Stores /></ManagerOnly>} />
            <Route path="/settings" element={<Settings />} />
          </Route>
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Suspense>
    </>
  );
}
