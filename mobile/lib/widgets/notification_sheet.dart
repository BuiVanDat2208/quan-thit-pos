import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/utils.dart';
import '../providers/notification_provider.dart';

class NotificationSheet extends ConsumerWidget {
  const NotificationSheet({super.key});

  static Future<void> show(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      useSafeArea: true,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
      builder: (_) => const NotificationSheet(),
    );
  }

  IconData _iconForType(String type) {
    switch (type) {
      case 'payment':
        return Icons.payments_outlined;
      case 'order':
        return Icons.receipt_long_outlined;
      case 'product':
        return Icons.inventory_2_outlined;
      case 'customer':
        return Icons.person_outline;
      default:
        return Icons.notifications_outlined;
    }
  }

  Color _colorForType(String type, ColorScheme cs) {
    switch (type) {
      case 'payment':
        return Colors.green.shade700;
      case 'order':
        return cs.primary;
      case 'product':
        return Colors.blue.shade700;
      case 'customer':
        return Colors.purple.shade700;
      default:
        return Colors.orange.shade800;
    }
  }

  String _formatRelativeTime(DateTime dt) {
    final diff = DateTime.now().difference(dt);
    if (diff.inSeconds < 60) return 'Vừa xong';
    if (diff.inMinutes < 60) return '${diff.inMinutes} phút trước';
    if (diff.inHours < 24) return '${diff.inHours} giờ trước';
    if (diff.inDays < 7) return '${diff.inDays} ngày trước';
    return fmtDate(dt);
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final notifState = ref.watch(notificationProvider);
    final cs = Theme.of(context).colorScheme;

    return DraggableScrollableSheet(
      expand: false,
      initialChildSize: 0.72,
      minChildSize: 0.4,
      maxChildSize: 0.92,
      builder: (_, scrollCtrl) => Column(
        children: [
          const SizedBox(height: 8),
          Container(
            width: 36,
            height: 4,
            decoration: BoxDecoration(
              color: cs.outlineVariant,
              borderRadius: BorderRadius.circular(2),
            ),
          ),
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 10, 8, 6),
            child: Row(
              children: [
                const Icon(Icons.notifications_active_outlined, size: 22),
                const SizedBox(width: 8),
                Text(
                  'Thông báo',
                  style: Theme.of(context)
                      .textTheme
                      .titleMedium
                      ?.copyWith(fontWeight: FontWeight.bold),
                ),
                if (notifState.unreadCount > 0) ...[
                  const SizedBox(width: 8),
                  Container(
                    padding:
                        const EdgeInsets.symmetric(horizontal: 8, vertical: 2),
                    decoration: BoxDecoration(
                      color: Colors.red.shade600,
                      borderRadius: BorderRadius.circular(12),
                    ),
                    child: Text(
                      '${notifState.unreadCount} mới',
                      style: const TextStyle(
                        color: Colors.white,
                        fontSize: 11,
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ),
                ],
                const Spacer(),
                if (notifState.unreadCount > 0)
                  TextButton(
                    onPressed: () =>
                        ref.read(notificationProvider.notifier).markAllRead(),
                    child: const Text('Đọc tất cả'),
                  ),
                if (notifState.items.isNotEmpty)
                  TextButton(
                    onPressed: () =>
                        ref.read(notificationProvider.notifier).clearAll(),
                    child:
                        const Text('Xóa', style: TextStyle(color: Colors.red)),
                  ),
              ],
            ),
          ),
          const Divider(height: 1),
          Expanded(
            child: notifState.items.isEmpty
                ? Center(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      children: [
                        Icon(
                          Icons.notifications_none,
                          size: 56,
                          color: cs.outline,
                        ),
                        const SizedBox(height: 8),
                        Text(
                          'Chưa có thông báo nào',
                          style: TextStyle(color: cs.onSurfaceVariant),
                        ),
                      ],
                    ),
                  )
                : ListView.separated(
                    controller: scrollCtrl,
                    itemCount: notifState.items.length,
                    separatorBuilder: (_, __) => const Divider(height: 1),
                    itemBuilder: (_, i) {
                      final n = notifState.items[i];
                      final color = _colorForType(n.type, cs);
                      return ListTile(
                        tileColor: n.isRead
                            ? null
                            : cs.primaryContainer.withOpacity(0.22),
                        leading: CircleAvatar(
                          backgroundColor: color.withOpacity(0.14),
                          child: Icon(_iconForType(n.type), color: color, size: 20),
                        ),
                        title: Row(
                          children: [
                            Expanded(
                              child: Text(
                                n.title,
                                style: TextStyle(
                                  fontWeight: n.isRead
                                      ? FontWeight.w500
                                      : FontWeight.bold,
                                  fontSize: 14,
                                ),
                              ),
                            ),
                            if (!n.isRead)
                              Container(
                                width: 8,
                                height: 8,
                                margin: const EdgeInsets.only(left: 6),
                                decoration: BoxDecoration(
                                  color: Colors.red.shade600,
                                  shape: BoxShape.circle,
                                ),
                              ),
                          ],
                        ),
                        subtitle: Column(
                          crossAxisAlignment: CrossAxisAlignment.start,
                          children: [
                            const SizedBox(height: 2),
                            Text(n.message, style: const TextStyle(fontSize: 13)),
                            const SizedBox(height: 4),
                            Text(
                              _formatRelativeTime(n.createdAt),
                              style: TextStyle(
                                fontSize: 11,
                                color: cs.onSurfaceVariant,
                              ),
                            ),
                          ],
                        ),
                        onTap: () {
                          if (!n.isRead) {
                            ref
                                .read(notificationProvider.notifier)
                                .markRead(n.id);
                          }
                        },
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
