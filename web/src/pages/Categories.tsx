import CrudPage from '../components/CrudPage';

interface Category {
  id: string;
  name: string;
  description?: string;
  sortOrder?: number;
}

export default function Categories() {
  return (
    <CrudPage<Category>
      title="Danh mục sản phẩm"
      endpoint="/categories"
      queryKey="categories"
      columns={[
        { key: 'name', label: 'Tên danh mục' },
        { key: 'description', label: 'Mô tả' },
        { key: 'sortOrder', label: 'Thứ tự', className: 'w-24 text-right' },
      ]}
      fields={[
        { name: 'name', label: 'Tên danh mục', required: true },
        { name: 'sortOrder', label: 'Thứ tự hiển thị', type: 'number' },
        { name: 'description', label: 'Mô tả', type: 'textarea' },
      ]}
      defaults={{ sortOrder: 0 }}
      toPayload={(v) => ({
        name: v.name,
        description: v.description || undefined,
        sortOrder: v.sortOrder === '' || v.sortOrder == null ? 0 : Number(v.sortOrder),
      })}
    />
  );
}
