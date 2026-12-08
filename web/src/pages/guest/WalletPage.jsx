import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Spinner } from '../../components/ui.jsx';
import { formatDateTime, formatVND } from '../../utils/format.js';

const TX_LABELS = { PAYMENT: 'Thanh toán', REFUND: 'Hoàn tiền', TOPUP: 'Nạp tiền' };
const QUICK_AMOUNTS = [500000, 1000000, 2000000, 5000000];
const PAGE_SIZE = 20;
const TOPUP_MIN = 10000;
const TOPUP_MAX = 100000000;

export default function WalletPage() {
  const [balance, setBalance] = useState(null);
  const [txs, setTxs] = useState([]);
  const [txTotal, setTxTotal] = useState(0);
  const [offset, setOffset] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [amount, setAmount] = useState('');
  const [topupBusy, setTopupBusy] = useState(false);
  const [notice, setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const w = await api.getWallet();
      setBalance(w.balance);
      const t = await api.getTransactions(PAGE_SIZE, offset);
      setTxs(t.items || []);
      setTxTotal(t.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }, [offset]);

  useEffect(() => {
    load();
  }, [load]);

  const amountNum = /^\d+$/.test(amount) ? parseInt(amount, 10) : NaN;
  const amountError =
    amount === ''
      ? ''
      : !Number.isInteger(amountNum) || amountNum < TOPUP_MIN || amountNum > TOPUP_MAX
        ? `Số tiền phải là số nguyên từ ${formatVND(TOPUP_MIN)} đến ${formatVND(TOPUP_MAX)}`
        : '';
  const canTopup = Number.isInteger(amountNum) && amountNum >= TOPUP_MIN && amountNum <= TOPUP_MAX && !topupBusy;

  async function handleTopup(e) {
    e.preventDefault();
    if (!canTopup) return;
    setTopupBusy(true);
    setNotice('');
    setError('');
    try {
      const d = await api.topup(amountNum);
      setBalance(d.balance);
      setNotice(`Nạp tiền thành công: +${formatVND(d.transaction.amount)}.`);
      setAmount('');
      setOffset(0);
      const t = await api.getTransactions(PAGE_SIZE, 0);
      setTxs(t.items || []);
      setTxTotal(t.total || 0);
    } catch (err) {
      setError(err.message);
    } finally {
      setTopupBusy(false);
    }
  }

  const pageStart = txTotal === 0 ? 0 : offset + 1;
  const pageEnd = Math.min(offset + txs.length, txTotal);

  return (
    <div className="animate-fade-in space-y-6">
      <div>
        <h1 className="text-2xl font-bold text-text sm:text-3xl">Ví của tôi</h1>
        <p className="mt-1 text-sm text-muted">Quản lý số dư và theo dõi lịch sử giao dịch đặt phòng.</p>
      </div>

      {error && <ErrorState error={error} onRetry={load} />}
      {notice && <Alert kind="success">{notice}</Alert>}

      {loading && balance === null ? (
        <Spinner label="Đang tải ví..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Cột trái: Số dư trên nền gradient xanh + Nạp tiền */}
          <div className="space-y-5 lg:col-span-4">
            <div className="rounded-card bg-gradient-to-br from-[#0369A1] to-[#0D9488] p-6 text-white shadow-soft-lg">
              <p className="text-xs font-semibold uppercase tracking-wider text-white/80">
                Số dư khả dụng
              </p>
              <p className="mt-2 text-3xl font-bold sm:text-4xl">
                {formatVND(balance)}
              </p>
            </div>

            <Card className="p-6">
              <h2 className="mb-4 border-b border-primary/10 pb-3 text-lg font-bold text-text">
                Nạp tiền vào ví
              </h2>
              <form onSubmit={handleTopup} className="space-y-4" noValidate>
                <Input
                  label={`Số tiền (${formatVND(TOPUP_MIN)} – ${formatVND(TOPUP_MAX)})`}
                  id="amount"
                  inputMode="numeric"
                  placeholder="VD: 1000000"
                  value={amount}
                  onChange={(e) => setAmount(e.target.value.replace(/[^0-9]/g, ''))}
                  error={amountError}
                />

                <div>
                  <span className="mb-2 block text-xs font-semibold text-muted">
                    Chọn nhanh mức nạp
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {QUICK_AMOUNTS.map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setAmount(String(val))}
                        className={`rounded-full px-3 py-2 text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-primary ${
                          amount === String(val)
                            ? 'bg-sun text-text'
                            : 'bg-primary-soft/70 text-text hover:bg-primary-soft'
                        }`}
                      >
                        {formatVND(val)}
                      </button>
                    ))}
                  </div>
                </div>

                <Button type="submit" className="w-full" disabled={!canTopup}>
                  {topupBusy ? 'Đang nạp...' : 'Nạp tiền'}
                </Button>
              </form>
            </Card>
          </div>

          {/* Cột phải: Lịch sử giao dịch */}
          <Card className="p-6 lg:col-span-8">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-primary/10 pb-3">
              <h2 className="text-lg font-bold text-text">Lịch sử giao dịch</h2>
              <span className="text-xs font-medium text-muted">
                Hiển thị {pageStart}–{pageEnd} / {txTotal}
              </span>
            </div>

            {!loading && txs.length === 0 ? (
              <p className="py-12 text-center text-sm text-muted">Chưa có giao dịch nào.</p>
            ) : (
              <>
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-primary/15 text-xs uppercase text-muted">
                        <th className="py-2.5 pr-4 font-semibold">Loại</th>
                        <th className="py-2.5 pr-4 font-semibold">Số tiền</th>
                        <th className="py-2.5 pr-4 font-semibold">Số dư sau</th>
                        <th className="py-2.5 pr-4 font-semibold">Booking</th>
                        <th className="py-2.5 font-semibold">Thời gian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-primary/10">
                      {txs.map((t) => {
                        const isCredit = t.type !== 'PAYMENT';
                        return (
                          <tr key={t.id} className="hover:bg-background/70">
                            <td className="py-3 pr-4 font-semibold text-text">
                              {TX_LABELS[t.type] || t.type}
                            </td>
                            <td
                              className={`py-3 pr-4 font-mono font-bold tabular-nums ${
                                isCredit ? 'text-success' : 'text-text'
                              }`}
                            >
                              {isCredit ? '+' : '−'}
                              {formatVND(t.amount)}
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-text">
                              {formatVND(t.balanceAfter)}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-muted">
                              {t.bookingId != null ? `#${t.bookingId}` : '—'}
                            </td>
                            <td className="py-3 text-xs text-muted">{formatDateTime(t.createdAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                <ul className="divide-y divide-primary/10 md:hidden">
                  {txs.map((t) => {
                    const isCredit = t.type !== 'PAYMENT';
                    return (
                      <li key={t.id} className="py-3.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-semibold text-text">
                            {TX_LABELS[t.type] || t.type}
                            {t.bookingId != null && (
                              <span className="ml-1.5 font-mono text-xs text-muted">#{t.bookingId}</span>
                            )}
                          </span>
                          <span
                            className={`font-mono text-sm font-bold tabular-nums ${
                              isCredit ? 'text-success' : 'text-text'
                            }`}
                          >
                            {isCredit ? '+' : '−'}
                            {formatVND(t.amount)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs text-muted">
                          <span>{formatDateTime(t.createdAt)}</span>
                          <span>Số dư: {formatVND(t.balanceAfter)}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            <div className="mt-6 flex items-center justify-between border-t border-primary/10 pt-4">
              <Button
                variant="secondary"
                disabled={offset === 0 || loading}
                onClick={() => setOffset(Math.max(0, offset - PAGE_SIZE))}
              >
                Trang trước
              </Button>
              <Button
                variant="secondary"
                disabled={pageEnd >= txTotal || loading}
                onClick={() => setOffset(offset + PAGE_SIZE)}
              >
                Trang sau
              </Button>
            </div>
          </Card>
        </div>
      )}
    </div>
  );
}
