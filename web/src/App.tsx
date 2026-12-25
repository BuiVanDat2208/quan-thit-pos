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
          <Route path="/finance" element={<Finance />} />
          <Route path="/einvoice" element={<EInvoice />} />
          <Route path="/products" element={<Products />} />
          <Route path="/categories" element={<Categories />} />
          <Route path="/inventory" element={<Inventory />} />
          <Route path="/purchase-orders" element={<PurchaseOrders />} />
          <Route path="/suppliers" element={<Suppliers />} />
          <Route path="/customers" element={<Customers />} />
          <Route path="/debts" element={<Debts />} />
          <Route path="/promotions" element={<Promotions />} />
          <Route path="/shifts" element={<Shifts />} />
          <Route path="/reports" element={<Reports />} />
          <Route path="/bank-accounts" element={<BankAccounts />} />
          <Route path="/users" element={<Users />} />
          <Route path="/stores" element={<Stores />} />
          <Route path="/settings" element={<Settings />} />
        </Route>
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
    </>
  );
}
