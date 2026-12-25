import { ReactElement } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './store/auth';
import Layout from './components/Layout';
import HeadsUpBanner from './components/HeadsUpBanner';
import { Toaster } from './components/Toast';
import Login from './pages/Login';
import Download from './pages/Download';
import Dashboard from './pages/Dashboard';
import Tables from './pages/Tables';
import Pos from './pages/Pos';
import Orders from './pages/Orders';
import Finance from './pages/Finance';
import EInvoice from './pages/EInvoice';
import Products from './pages/Products';
import Categories from './pages/Categories';
import Inventory from './pages/Inventory';
import PurchaseOrders from './pages/PurchaseOrders';
import Suppliers from './pages/Suppliers';
import Customers from './pages/Customers';
import Debts from './pages/Debts';
import Promotions from './pages/Promotions';
import Shifts from './pages/Shifts';
import Reports from './pages/Reports';
import BankAccounts from './pages/BankAccounts';
import Users from './pages/Users';
import Stores from './pages/Stores';
import Settings from './pages/Settings';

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
      <HeadsUpBanner />
      <Toaster />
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
    </>
  );
}
