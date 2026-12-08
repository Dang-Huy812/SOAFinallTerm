import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api.js';
import { Alert, Button, Card, ErrorState, Input, Spinner } from '../../components/ui.jsx';
import { formatDateTime, formatVND } from '../../utils/format.js';

const TX_LABELS = { PAYMENT: 'Thanh toán', REFUND: 'Hoàn tiền', TOPUP: 'Nạp tiền' };
const QUICK_AMOUNTS = [500000, 1000000, 2000000, 5000000];
const PAGE_SIZE = 20;
const TOPUP_MIN = 10000;
const TOPUP_MAX = 100000000;

// Trang ví: số dư cỡ lớn, chọn nhanh mức nạp (chỉ điền vào ô), lịch sử kiểu sổ cái.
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
    <div className="animate-editorial-in space-y-6">
      <div>
        <p className="text-[11px] font-semibold uppercase tracking-[0.18em] text-lacquer">
          Tài chính cá nhân
        </p>
        <h1 className="mt-1 font-serif text-3xl font-semibold text-ink">Ví của tôi</h1>
      </div>

      {error && <ErrorState error={error} onRetry={load} />}
      {notice && <Alert kind="success">{notice}</Alert>}

      {loading && balance === null ? (
        <Spinner label="Đang tải ví..." />
      ) : (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          {/* Cột trái: Số dư cỡ lớn + Nạp tiền */}
          <div className="space-y-5 lg:col-span-4">
            <Card className="border-ink/25 bg-ivory p-6">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-ash">
                Số dư khả dụng
              </p>
              <p className="mt-2 font-serif text-3xl font-semibold text-jade sm:text-4xl">
                {formatVND(balance)}
              </p>
            </Card>

            <Card className="p-6">
              <h2 className="mb-4 border-b border-ink/15 pb-3 font-serif text-xl font-semibold text-ink">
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
                  <span className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.14em] text-ash">
                    Chọn nhanh mức nạp
                  </span>
                  <div className="grid grid-cols-2 gap-2">
                    {QUICK_AMOUNTS.map((val) => (
                      <button
                        key={val}
                        type="button"
                        onClick={() => setAmount(String(val))}
                        className={`rounded-[2px] border px-2.5 py-2 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-lacquer ${
                          amount === String(val)
                            ? 'border-lacquer bg-lacquer-soft text-lacquer-dark'
                            : 'border-ink/20 bg-paper/70 text-ink hover:border-ink/50'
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

          {/* Cột phải: Sổ cái giao dịch */}
          <Card className="p-6 lg:col-span-8">
            <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2 border-b border-ink/15 pb-3">
              <h2 className="font-serif text-xl font-semibold text-ink">Sổ cái giao dịch</h2>
              <span className="text-xs text-ash">
                Hiển thị {pageStart}–{pageEnd} / {txTotal}
              </span>
            </div>

            {!loading && txs.length === 0 ? (
              <p className="py-12 text-center text-sm text-ash">Chưa có giao dịch nào.</p>
            ) : (
              <>
                {/* Bảng sổ cái trên desktop/tablet */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full text-left text-sm">
                    <thead>
                      <tr className="border-b border-ink/20 text-[11px] uppercase tracking-[0.14em] text-ash">
                        <th className="py-2.5 pr-4 font-semibold">Loại</th>
                        <th className="py-2.5 pr-4 font-semibold">Số tiền</th>
                        <th className="py-2.5 pr-4 font-semibold">Số dư sau</th>
                        <th className="py-2.5 pr-4 font-semibold">Booking</th>
                        <th className="py-2.5 font-semibold">Thời gian</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink/10">
                      {txs.map((t) => {
                        const isCredit = t.type !== 'PAYMENT';
                        return (
                          <tr key={t.id} className="hover:bg-paper/45">
                            <td className="py-3 pr-4 font-medium text-ink">
                              {TX_LABELS[t.type] || t.type}
                            </td>
                            <td
                              className={`py-3 pr-4 font-mono font-semibold tabular-nums ${
                                isCredit ? 'text-jade' : 'text-ink'
                              }`}
                            >
                              {isCredit ? '+' : '−'}
                              {formatVND(t.amount)}
                            </td>
                            <td className="py-3 pr-4 font-mono tabular-nums text-ink">
                              {formatVND(t.balanceAfter)}
                            </td>
                            <td className="py-3 pr-4 font-mono text-xs text-ash">
                              {t.bookingId != null ? `#${t.bookingId}` : '—'}
                            </td>
                            <td className="py-3 text-xs text-ash">{formatDateTime(t.createdAt)}</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Danh sách trên mobile */}
                <ul className="divide-y divide-ink/15 md:hidden">
                  {txs.map((t) => {
                    const isCredit = t.type !== 'PAYMENT';
                    return (
                      <li key={t.id} className="py-3.5">
                        <div className="flex items-baseline justify-between gap-2">
                          <span className="text-sm font-medium text-ink">
                            {TX_LABELS[t.type] || t.type}
                            {t.bookingId != null && (
                              <span className="ml-1.5 font-mono text-xs text-ash">#{t.bookingId}</span>
                            )}
                          </span>
                          <span
                            className={`font-mono text-sm font-semibold tabular-nums ${
                              isCredit ? 'text-jade' : 'text-ink'
                            }`}
                          >
                            {isCredit ? '+' : '−'}
                            {formatVND(t.amount)}
                          </span>
                        </div>
                        <div className="mt-1 flex items-center justify-between text-xs text-ash">
                          <span>{formatDateTime(t.createdAt)}</span>
                          <span>Số dư: {formatVND(t.balanceAfter)}</span>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </>
            )}

            <div className="mt-6 flex items-center justify-between border-t border-ink/15 pt-4">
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
