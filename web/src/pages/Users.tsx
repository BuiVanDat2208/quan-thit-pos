import CrudPage from '../components/CrudPage';
import { useAuth } from '../store/auth';

interface UserRow {
  id: string;
  name: string;
  email: string;
  phone?: string;
  role: 'OWNER' | 'MANAGER' | 'CASHIER';
  storeIds?: string[];
  active?: boolean;
}

const ROLE_LABEL: Record<string, string> = {
  OWNER: 'Chủ cửa hàng',
  MANAGER: 'Quản lý',
  CASHIER: 'Thu ngân',
};

export default function Users() {
  const stores = useAuth((s) => s.stores);
  const storeMap = new Map(stores.map((s) => [s.id, s.name]));

  return (
    <CrudPage<UserRow>
      title="Nhân viên"
      endpoint="/users"
      queryKey="users"
      columns={[
        { key: 'name', label: 'Họ tên', render: (r) => <span className="font-medium">{r.name}</span> },
        { key: 'email', label: 'Email' },
        { key: 'phone', label: 'SĐT' },
        {
          key: 'role',
          label: 'Vai trò',
          render: (r) => (
            <span className="rounded-full bg-brand-50 px-2 py-0.5 text-xs font-medium text-brand-700">
              {ROLE_LABEL[r.role] || r.role}
            </span>
          ),
        },
        {
          key: 'storeIds',
          label: 'Cửa hàng phụ trách',
          render: (r) => (r.storeIds || []).map((id) => storeMap.get(id) || id).join(', ') || 'Tất cả',
        },
      ]}
      fields={[
        { name: 'name', label: 'Họ tên', required: true },
        { name: 'email', label: 'Email', required: true },
        { name: 'password', label: 'Mật khẩu', type: 'password', required: true, hideOnEdit: true },
        { name: 'phone', label: 'Số điện thoại' },
        {
          name: 'role',
          label: 'Vai trò',
          type: 'select',
          required: true,
          options: [
            { value: 'CASHIER', label: 'Thu ngân (CASHIER)' },
            { value: 'MANAGER', label: 'Quản lý (MANAGER)' },
            { value: 'OWNER', label: 'Chủ cửa hàng (OWNER)' },
          ],
        },
        {
          name: 'storeIds',
          label: 'Cửa hàng được phép truy cập',
          type: 'multiselect',
          options: stores.map((s) => ({ value: s.id, label: s.name })),
        },
      ]}
      defaults={{ role: 'CASHIER', storeIds: [] }}
      fromRow={(r) => ({
        name: r.name,
        email: r.email,
        phone: r.phone || '',
        role: r.role,
        storeIds: r.storeIds || [],
      })}
      toPayload={(v) => {
        const out: Record<string, unknown> = {
          name: v.name,
          email: v.email,
          phone: v.phone || undefined,
          role: v.role,
          storeIds: Array.isArray(v.storeIds) ? v.storeIds : [],
        };
        if (v.password) out.password = v.password;
        return out;
      }}
    />
  );
}
