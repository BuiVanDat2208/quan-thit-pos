import 'package:fl_chart/fl_chart.dart';
import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';
import '../core/settings.dart';
import '../core/utils.dart';
import '../models/models.dart';
import '../providers/app_providers.dart';

class ReportsScreen extends ConsumerStatefulWidget {
  const ReportsScreen({super.key});

  @override
  ConsumerState<ReportsScreen> createState() => _ReportsScreenState();
}

class _ReportsScreenState extends ConsumerState<ReportsScreen> {
  int _days = 7;
  bool _loading = true;
  String? _error;

  ReportSummary _summary = const ReportSummary();
  List<SalesByDay> _salesByDay = [];
  List<TopProduct> _topProducts = [];
  int _inventoryValue = 0;

  @override
  void initState() {
    super.initState();
    Future.microtask(_load);
  }

  Future<void> _loadLocalFallback() async {
    final db = ref.read(localDbProvider);
    final rawOrders = await db.getAllLocalOrders();
    final products = await db.getProducts(limit: 500);

    final now = DateTime.now();
    final from = DateTime(now.year, now.month, now.day)
        .subtract(Duration(days: _days - 1));

    final costMap = {for (final p in products) p.id: p.cost};
    final invVal = products
        .where((p) => p.trackStock)
        .fold<int>(0, (s, p) => s + (p.cost * p.stock));

    int revenue = 0;
    int profit = 0;
    int ordersCount = 0;
    final dayBuckets = <String, int>{};
    final topQty = <String, int>{};
    final topRev = <String, int>{};
    final topNames = <String, String>{};

    for (var i = 0; i < _days; i++) {
      final d = from.add(Duration(days: i));
      final key =
          '${d.year}-${d.month.toString().padLeft(2, '0')}-${d.day.toString().padLeft(2, '0')}';
      dayBuckets[key] = 0;
    }

    for (final raw in rawOrders) {
      final o = Order.fromJson(raw, offlinePending: true);
      if (o.status == 'CANCELLED' || o.status == 'REFUNDED') continue;
      final dt = DateTime.tryParse(o.createdAt ?? '')?.toLocal() ?? now;
      if (dt.isBefore(from)) continue;

      ordersCount++;
      revenue += o.total;
      final key =
          '${dt.year}-${dt.month.toString().padLeft(2, '0')}-${dt.day.toString().padLeft(2, '0')}';
      dayBuckets[key] = (dayBuckets[key] ?? 0) + o.total;

      int orderCost = 0;
      for (final it in o.items) {
        orderCost += (costMap[it.productId] ?? 0) * it.qty;
        topQty[it.productId] = (topQty[it.productId] ?? 0) + it.qty;
        topRev[it.productId] = (topRev[it.productId] ?? 0) + it.total;
        topNames[it.productId] = it.productName;
      }
      profit += (o.total - orderCost);
    }

    final byDay = dayBuckets.entries
        .map((e) => SalesByDay(date: e.key, revenue: e.value))
        .toList();
    final topList = topRev.keys
        .map(
          (id) => TopProduct(
            productId: id,
            name: topNames[id] ?? 'Món ăn',
            qtySold: topQty[id] ?? 0,
            revenue: topRev[id] ?? 0,
          ),
        )
        .toList()
      ..sort((a, b) => b.revenue.compareTo(a.revenue));

    if (mounted) {
      setState(() {
        _summary = ReportSummary(
          revenue: revenue,
          ordersCount: ordersCount,
          profit: profit,
          inventoryValue: invVal,
        );
        _salesByDay = byDay;
        _topProducts = topList.take(10).toList();
        _inventoryValue = invVal;
        _loading = false;
      });
    }
  }

  Future<void> _load() async {
    setState(() {
      _loading = true;
      _error = null;
    });
    if (ref.read(settingsProvider).standaloneMode) {
      await _loadLocalFallback();
      return;
    }

    final now = DateTime.now();
    final from = DateTime(now.year, now.month, now.day)
        .subtract(Duration(days: _days - 1));
    final q = {
      'from': from.toIso8601String(),
      'to': now.toIso8601String(),
    };
    try {
      final api = ref.read(apiClientProvider);
      final results = await Future.wait([
        api.get('/reports/summary', query: q),
        api.get('/reports/sales-by-day', query: q),
        api.get('/reports/top-products', query: {...q, 'limit': 10}),
        api.get('/reports/inventory-value'),
      ]);

      final sum = ReportSummary.fromJson(asMap(results[0].data));
      final byDay = unwrapList(results[1].data)
          .map((e) => SalesByDay.fromJson(asMap(e)))
          .toList();
      final top = unwrapList(results[2].data)
          .map((e) => TopProduct.fromJson(asMap(e)))
          .toList();
      final invMap = asMap(results[3].data);
      final invVal = asInt(
        invMap['totalValue'] ?? invMap['inventoryValue'] ?? invMap['value'],
      );

      setState(() {
        _summary = sum;
        _salesByDay = byDay;
        _topProducts = top;
        _inventoryValue = invVal > 0 ? invVal : sum.inventoryValue;
        _loading = false;
      });
    } catch (e) {
      if (isNetworkError(e)) {
        await _loadLocalFallback();
      } else {
        setState(() {
          _loading = false;
          _error = apiErrorMessage(e);
        });
      }
    }
  }

  @override
  Widget build(BuildContext context) {
    final cs = Theme.of(context).colorScheme;
    return RefreshIndicator(
      onRefresh: _load,
      child: ListView(
        padding: const EdgeInsets.all(14),
        children: [
          SegmentedButton<int>(
            segments: const [
              ButtonSegment(value: 1, label: Text('Hôm nay')),
              ButtonSegment(value: 7, label: Text('7 ngày')),
              ButtonSegment(value: 30, label: Text('30 ngày')),
            ],
            selected: {_days},
            onSelectionChanged: (v) {
              setState(() => _days = v.first);
              _load();
            },
          ),
          const SizedBox(height: 14),
          if (_loading)
            const Padding(
              padding: EdgeInsets.all(40),
              child: Center(child: CircularProgressIndicator()),
            )
          else if (_error != null)
            Card(
              color: cs.errorContainer,
              child: Padding(
                padding: const EdgeInsets.all(12),
                child: Text(_error!),
              ),
            )
          else ...[
            GridView.count(
              crossAxisCount: 2,
              shrinkWrap: true,
              physics: const NeverScrollableScrollPhysics(),
              mainAxisSpacing: 8,
              crossAxisSpacing: 8,
              childAspectRatio: 1.85,
              children: [
                _kpiCard(
                  'Doanh thu',
                  fmtMoney(_summary.revenue),
                  Icons.payments,
                  Colors.green,
                ),
                _kpiCard(
                  'Số đơn hàng',
                  '${_summary.ordersCount}',
                  Icons.receipt_long,
                  Colors.blue,
                ),
                _kpiCard(
                  'Lợi nhuận gộp',
                  fmtMoney(_summary.profit),
                  Icons.trending_up,
                  cs.primary,
                ),
                _kpiCard(
                  'Giá trị tồn kho',
                  fmtMoney(_inventoryValue),
                  Icons.warehouse,
                  Colors.orange,
                ),
              ],
            ),
            const SizedBox(height: 18),
            const Text(
              'Biểu đồ doanh thu theo ngày',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 10),
            Card(
              child: Padding(
                padding: const EdgeInsets.fromLTRB(12, 20, 16, 12),
                child: SizedBox(
                  height: 210,
                  child: _salesByDay.isEmpty
                      ? const Center(child: Text('Chưa có dữ liệu biểu đồ'))
                      : BarChart(
                          BarChartData(
                            gridData: const FlGridData(
                              show: true,
                              drawVerticalLine: false,
                            ),
                            borderData: FlBorderData(show: false),
                            titlesData: FlTitlesData(
                              topTitles: const AxisTitles(
                                sideTitles: SideTitles(showTitles: false),
                              ),
                              rightTitles: const AxisTitles(
                                sideTitles: SideTitles(showTitles: false),
                              ),
                              leftTitles: AxisTitles(
                                sideTitles: SideTitles(
                                  showTitles: true,
                                  reservedSize: 48,
                                  getTitlesWidget: (v, meta) {
                                    if (v == 0) {
                                      return const Text(
                                        '0',
                                        style: TextStyle(fontSize: 10),
                                      );
                                    }
                                    final k = v >= 1000000
                                        ? '${(v / 1000000).toStringAsFixed(1)}M'
                                        : '${(v / 1000).round()}k';
                                    return Text(
                                      k,
                                      style: const TextStyle(fontSize: 10),
                                    );
                                  },
                                ),
                              ),
                              bottomTitles: AxisTitles(
                                sideTitles: SideTitles(
                                  showTitles: true,
                                  getTitlesWidget: (v, meta) {
                                    final i = v.toInt();
                                    if (i < 0 || i >= _salesByDay.length) {
                                      return const SizedBox.shrink();
                                    }
                                    final d = _salesByDay[i].date;
                                    final short =
                                        d.length >= 10 ? d.substring(5, 10) : d;
                                    return Padding(
                                      padding: const EdgeInsets.only(top: 6),
                                      child: Text(
                                        short,
                                        style: const TextStyle(fontSize: 10),
                                      ),
                                    );
                                  },
                                ),
                              ),
                            ),
                            barGroups: List.generate(_salesByDay.length, (i) {
                              return BarChartGroupData(
                                x: i,
                                barRods: [
                                  BarChartRodData(
                                    toY: _salesByDay[i].revenue.toDouble(),
                                    color: cs.primary,
                                    width: _salesByDay.length > 10 ? 8 : 16,
                                    borderRadius: const BorderRadius.vertical(
                                      top: Radius.circular(4),
                                    ),
                                  ),
                                ],
                              );
                            }),
                          ),
                        ),
                ),
              ),
            ),
            const SizedBox(height: 18),
            const Text(
              'Món / Sản phẩm bán chạy',
              style: TextStyle(fontSize: 16, fontWeight: FontWeight.bold),
            ),
            const SizedBox(height: 8),
            if (_topProducts.isEmpty)
              const Card(
                child: Padding(
                  padding: EdgeInsets.all(16),
                  child: Text('Chưa có món bán ra trong kỳ này'),
                ),
              )
            else
              Card(
                child: Column(
                  children: _topProducts.asMap().entries.map((entry) {
                    final idx = entry.key;
                    final p = entry.value;
                    return ListTile(
                      leading: CircleAvatar(child: Text('${idx + 1}')),
                      title: Text(
                        p.name,
                        style: const TextStyle(fontWeight: FontWeight.w600),
                      ),
                      subtitle: Text('Đã bán: ${p.qtySold}'),
                      trailing: Text(
                        fmtMoney(p.revenue),
                        style: const TextStyle(fontWeight: FontWeight.bold),
                      ),
                    );
                  }).toList(),
                ),
              ),
          ],
        ],
      ),
    );
  }

  Widget _kpiCard(String title, String value, IconData icon, Color color) {
    return Card(
      margin: EdgeInsets.zero,
      child: Padding(
        padding: const EdgeInsets.all(12),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          mainAxisAlignment: MainAxisAlignment.spaceBetween,
          children: [
            Row(
              children: [
                Icon(icon, size: 18, color: color),
                const SizedBox(width: 6),
                Expanded(
                  child: Text(
                    title,
                    style: const TextStyle(fontSize: 12),
                    overflow: TextOverflow.ellipsis,
                  ),
                ),
              ],
            ),
            Text(
              value,
              style: TextStyle(
                fontSize: 16,
                fontWeight: FontWeight.bold,
                color: color,
              ),
              overflow: TextOverflow.ellipsis,
            ),
          ],
        ),
      ),
    );
  }
}
