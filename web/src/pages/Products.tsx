import { useQuery } from '@tanstack/react-query';
import CrudPage from '../components/CrudPage';
import { api, listOf } from '../lib/api';
import { money } from '../lib/format';

interface Category {
  id: string;
  name: string;
}

interface Product {
  id: string;
  sku?: string;
  barcode?: string;
  name: string;
  unit?: string;
  price: number;
  cost?: number;
  trackStock?: boolean;
  categoryId?: string;
  category?: Category;
  imageUrl?: string;
}

export default function Products() {
  const { data: catData } = useQuery({
    queryKey: ['categories-all'],
    queryFn: async () => listOf<Category>((await api.get('/categories', { params: { limit: 200 } })).data),
  });
  const categories = catData || [];
  const catMap = new Map(categories.map((c) => [c.id, c.name]));

  return (
    <CrudPage<Product>
      title="Sản phẩm"
      endpoint="/products"
      queryKey="products"
      columns={[
        { key: 'sku', label: 'SKU' },
        { key: 'barcode', label: 'Mã vạch' },
        {
          key: 'name',
          label: 'Tên sản phẩm',
          render: (r) => (
            <div className="flex items-center gap-2">
              {r.imageUrl && <img src={r.imageUrl} alt="" className="h-8 w-8 rounded object-cover" />}
              <span className="font-medium">{r.name}</span>
            </div>
          ),
        },
        {
          key: 'categoryId',
          label: 'Danh mục',
          render: (r) => r.category?.name || (r.categoryId ? catMap.get(r.categoryId) : '') || '—',
        },
        { key: 'unit', label: 'ĐVT' },
        { key: 'price', label: 'Giá bán', className: 'text-right font-medium', render: (r) => money(r.price) },
        { key: 'cost', label: 'Giá vốn', className: 'text-right text-slate-500', render: (r) => money(r.cost) },
        {
          key: 'trackStock',
          label: 'Quản lý kho',
          render: (r) => (
            <span className={`rounded-full px-2 py-0.5 text-xs ${r.trackStock !== false ? 'bg-green-100 text-green-700' : 'bg-slate-100 text-slate-600'}`}>
              {r.trackStock !== false ? 'Có' : 'Không'}
            </span>
          ),
        },
      ]}
      fields={[
        { name: 'name', label: 'Tên sản phẩm', required: true },
        { name: 'categoryId', label: 'Danh mục', type: 'select', options: categories.map((c) => ({ value: c.id, label: c.name })) },
        { name: 'sku', label: 'Mã SKU' },
        { name: 'barcode', label: 'Mã vạch (Barcode)' },
        { name: 'unit', label: 'Đơn vị tính', placeholder: 'Cái, Hộp, Chai...' },
        { name: 'price', label: 'Giá bán (VND)', type: 'number', required: true },
        { name: 'cost', label: 'Giá vốn (VND)', type: 'number' },
        { name: 'imageUrl', label: 'URL hình ảnh' },
        { name: 'trackStock', label: 'Theo dõi tồn kho', type: 'checkbox' },
      ]}
      defaults={{ unit: 'Đĩa', price: '', cost: '', trackStock: false }}
      fromRow={(r) => ({
        name: r.name,
        categoryId: r.categoryId || r.category?.id || '',
        sku: r.sku || '',
        barcode: r.barcode || '',
        unit: r.unit || 'Đĩa',
        price: r.price ? r.price : '',
        cost: r.cost ? r.cost : '',
        imageUrl: r.imageUrl || '',
        trackStock: r.trackStock ?? false,
      })}
      toPayload={(v) => ({
        name: v.name,
        categoryId: v.categoryId || undefined,
        sku: v.sku || undefined,
        barcode: v.barcode || undefined,
        unit: v.unit || 'Cái',
        price: Math.round(Number(v.price || 0)),
        cost: Math.round(Number(v.cost || 0)),
        imageUrl: v.imageUrl || undefined,
        trackStock: Boolean(v.trackStock),
      })}
    />
  );
}
