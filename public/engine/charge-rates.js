/* TradeDesk canonical dated Indian market charge rate table.
 * Shared directly by public/engine/td-core.js (TD.bt.charges) and src/lib/fnoCore.ts (estimateIndianCharges).
 * All rates are decimals (e.g. 0.0005 = 0.05%).
 *
 * Official sources verified as of 2026-12-21:
 *  - Union Budget 2026 / Finance Act 2026 (eff. 2026-04-01):
 *      Futures STT 0.05% on sell; Options STT 0.15% on sell premium & 0.15% of intrinsic value on exercise.
 *      Equity delivery/intraday STT unchanged.
 *  - Finance Act 2024 & NSE Circular NSE/FATAX/63809 (eff. 2024-10-01):
 *      Futures STT 0.02% on sell; Options STT 0.10% on sell premium; Exercise STT 0.125%.
 *  - SEBI "True-to-Label" Circular (eff. 2024-10-01):
 *      Flat NSE txn charges: Eq 0.00297%, Fut 0.00173%, Opt 0.03503% (premium).
 *  - BSE Notice No. 20261217-22 (eff. 2027-01-01):
 *      BSE Sensex/Bankex Options txn charge 0.0355% (was 0.0325% through 2026-12-31); BSE Index Futures NIL.
 *  - MCX Commodity Derivatives (non-agri CTT under Finance Act / MCX circulars):
 *      CTT: Futures 0.01% on sell, Options 0.05% on sell premium.
 *      MCX txn charges: Futures 0.0021%, Options 0.0418% (premium).
 *  - Indian Stamp Act, 2019 (eff. 2020-07-01, buy side only):
 *      Eq Delivery 0.015%, Eq Intraday 0.003%, Futures 0.002%, Options 0.003%.
 *  - SEBI Turnover Fee: Rs. 10 per crore (0.0001%). GST: 18% on (Brokerage + Exchange Txn + SEBI Fee).
 */
(function (root) {
  'use strict';

  var AS_OF_DATE = '2026-12-21';

  var SOURCES = [
    {
      label: 'Union Budget 2026 / Finance Act 2026 (STT F&O revision)',
      effectiveFrom: '2026-04-01',
      url: 'https://www.indiabudget.gov.in/',
      note: 'Index/Equity Futures STT 0.05% sell; Options STT 0.15% sell premium & 0.15% intrinsic on exercise.',
    },
    {
      label: 'Finance Act 2024 & NSE/FATAX/63809',
      effectiveFrom: '2024-10-01',
      url: 'https://www.nseindia.com/',
      note: 'Futures STT 0.02% sell; Options STT 0.10% sell premium; Exercise STT 0.125%.',
    },
    {
      label: 'SEBI True-to-Label Transaction Charges Circular (NSE)',
      effectiveFrom: '2024-10-01',
      url: 'https://www.nseindia.com/',
      note: 'Uniform flat NSE fees: Eq 0.00297%, Futures 0.00173%, Options 0.03503% (premium).',
    },
    {
      label: 'BSE Notice No. 20261217-22 (Sensex/Bankex Options)',
      effectiveFrom: '2027-01-01',
      url: 'https://www.bseindia.com/',
      note: 'BSE Sensex/Bankex Options 0.0325% through 2026-12-31, 0.0355% eff. 2027-01-01; Index Futures NIL.',
    },
    {
      label: 'MCX Commodity Derivatives Circulars & CTT Schedule',
      effectiveFrom: '2020-07-01',
      url: 'https://www.mcxindia.com/',
      note: 'Non-agri CTT: Futures 0.01% sell, Options 0.05% sell premium. MCX txn: Fut 0.0021%, Opt 0.0418%.',
    },
    {
      label: 'Indian Stamp Act, 2019 (Uniform Stamp Duty Rules)',
      effectiveFrom: '2020-07-01',
      url: 'https://www.sebi.gov.in/',
      note: 'Buy side only: Eq Del 0.015%, Eq Intraday 0.003%, Futures 0.002%, Options 0.003%.',
    },
    {
      label: 'SEBI Turnover Fees & GST Council Rate Schedule',
      effectiveFrom: '2020-07-01',
      url: 'https://www.sebi.gov.in/',
      note: 'SEBI fee Rs 10/crore (0.0001%); GST 18% on brokerage + exchange txn + SEBI fee.',
    },
  ];

  // Sorted ascending by effectiveFrom (YYYY-MM-DD)
  var SCHEDULES = [
    {
      effectiveFrom: '2020-07-01',
      label: 'Pre-Oct 2024 (Indian Stamp Act 2019)',
      sebi: 0.000001,
      gst: 0.18,
      brokerageFlat: 20,
      brokeragePct: 0.0003,
      stt: {
        equityDeliveryBuy: 0.001,
        equityDeliverySell: 0.001,
        equityIntradaySell: 0.00025,
        futuresSell: 0.000125,
        optionsSell: 0.000625,
        optionsExercise: 0.00125,
      },
      ctt: {
        mcxFuturesSell: 0.0001,
        mcxOptionsSell: 0.0005,
        mcxOptionsExercise: 0.00125,
      },
      exchange: {
        NSE: {
          equityDelivery: 0.0000325,
          equityIntraday: 0.0000325,
          futures: 0.000019,
          options: 0.0005,
        },
        BSE: {
          equityDelivery: 0.0000375,
          equityIntraday: 0.0000375,
          futures: 0,
          options: 0.000325,
        },
        MCX: {
          futures: 0.000021,
          options: 0.000418,
        },
      },
      stampBuy: {
        equityDelivery: 0.00015,
        equityIntraday: 0.00003,
        futures: 0.00002,
        options: 0.00003,
        mcxFutures: 0.00002,
        mcxOptions: 0.00003,
      },
    },
    {
      effectiveFrom: '2024-10-01',
      label: 'Oct 2024 – Mar 2026 (Finance Act 2024 & True-to-Label)',
      sebi: 0.000001,
      gst: 0.18,
      brokerageFlat: 20,
      brokeragePct: 0.0003,
      stt: {
        equityDeliveryBuy: 0.001,
        equityDeliverySell: 0.001,
        equityIntradaySell: 0.00025,
        futuresSell: 0.0002,
        optionsSell: 0.001,
        optionsExercise: 0.00125,
      },
      ctt: {
        mcxFuturesSell: 0.0001,
        mcxOptionsSell: 0.0005,
        mcxOptionsExercise: 0.00125,
      },
      exchange: {
        NSE: {
          equityDelivery: 0.0000297,
          equityIntraday: 0.0000297,
          futures: 0.0000173,
          options: 0.0003503,
        },
        BSE: {
          equityDelivery: 0.0000375,
          equityIntraday: 0.0000375,
          futures: 0,
          options: 0.000325,
        },
        MCX: {
          futures: 0.000021,
          options: 0.000418,
        },
      },
      stampBuy: {
        equityDelivery: 0.00015,
        equityIntraday: 0.00003,
        futures: 0.00002,
        options: 0.00003,
        mcxFutures: 0.00002,
        mcxOptions: 0.00003,
      },
    },
    {
      effectiveFrom: '2026-04-01',
      label: 'From 1 Apr 2026 (Union Budget 2026 STT Revision)',
      sebi: 0.000001,
      gst: 0.18,
      brokerageFlat: 20,
      brokeragePct: 0.0003,
      stt: {
        equityDeliveryBuy: 0.001,
        equityDeliverySell: 0.001,
        equityIntradaySell: 0.00025,
        futuresSell: 0.0005,
        optionsSell: 0.0015,
        optionsExercise: 0.0015,
      },
      ctt: {
        mcxFuturesSell: 0.0001,
        mcxOptionsSell: 0.0005,
        mcxOptionsExercise: 0.00125,
      },
      exchange: {
        NSE: {
          equityDelivery: 0.0000297,
          equityIntraday: 0.0000297,
          futures: 0.0000173,
          options: 0.0003503,
        },
        BSE: {
          equityDelivery: 0.0000375,
          equityIntraday: 0.0000375,
          futures: 0,
          options: 0.000325,
        },
        MCX: {
          futures: 0.000021,
          options: 0.000418,
        },
      },
      stampBuy: {
        equityDelivery: 0.00015,
        equityIntraday: 0.00003,
        futures: 0.00002,
        options: 0.00003,
        mcxFutures: 0.00002,
        mcxOptions: 0.00003,
      },
    },
    {
      effectiveFrom: '2027-01-01',
      label: 'From 1 Jan 2027 (BSE Notice 20261217-22)',
      sebi: 0.000001,
      gst: 0.18,
      brokerageFlat: 20,
      brokeragePct: 0.0003,
      stt: {
        equityDeliveryBuy: 0.001,
        equityDeliverySell: 0.001,
        equityIntradaySell: 0.00025,
        futuresSell: 0.0005,
        optionsSell: 0.0015,
        optionsExercise: 0.0015,
      },
      ctt: {
        mcxFuturesSell: 0.0001,
        mcxOptionsSell: 0.0005,
        mcxOptionsExercise: 0.00125,
      },
      exchange: {
        NSE: {
          equityDelivery: 0.0000297,
          equityIntraday: 0.0000297,
          futures: 0.0000173,
          options: 0.0003503,
        },
        BSE: {
          equityDelivery: 0.0000375,
          equityIntraday: 0.0000375,
          futures: 0,
          options: 0.000355,
        },
        MCX: {
          futures: 0.000021,
          options: 0.000418,
        },
      },
      stampBuy: {
        equityDelivery: 0.00015,
        equityIntraday: 0.00003,
        futures: 0.00002,
        options: 0.00003,
        mcxFutures: 0.00002,
        mcxOptions: 0.00003,
      },
    },
  ];

  function toIsoDate(input) {
    if (!input) return AS_OF_DATE;
    if (typeof input === 'string') {
      if (/^\d{4}-\d{2}-\d{2}/.test(input)) return input.slice(0, 10);
      var parsed = Date.parse(input);
      if (Number.isFinite(parsed)) return new Date(parsed).toISOString().slice(0, 10);
      return AS_OF_DATE;
    }
    if (typeof input === 'number' && Number.isFinite(input)) {
      return new Date(input).toISOString().slice(0, 10);
    }
    if (input instanceof Date && Number.isFinite(input.getTime())) {
      return input.toISOString().slice(0, 10);
    }
    return AS_OF_DATE;
  }

  function getSchedule(tradeDate) {
    var d = toIsoDate(tradeDate);
    var picked = SCHEDULES[0];
    for (var i = 0; i < SCHEDULES.length; i++) {
      if (d >= SCHEDULES[i].effectiveFrom) picked = SCHEDULES[i];
      else break;
    }
    return picked;
  }

  function round2(n) {
    return Math.round((n + Number.EPSILON) * 100) / 100;
  }

  function normalizeSegmentKey(productOrSegment, exchange, isOption) {
    var s = String(productOrSegment || 'delivery').toUpperCase();
    var ex = String(exchange || '').toUpperCase();
    if (s.indexOf('MCX') === 0 || ex === 'MCX') {
      return { exch: 'MCX', kind: isOption || s === 'OPTIONS' || s === 'MCX_OPTIONS' ? 'mcxOptions' : 'mcxFutures' };
    }
    var exch = ex === 'BSE' ? 'BSE' : 'NSE';
    if (s === 'DELIVERY' || s === 'EQUITY' || s === 'EQUITY_DELIVERY') {
      return { exch: exch, kind: 'equityDelivery' };
    }
    if (s === 'INTRADAY' || s === 'EQUITY_INTRADAY') {
      return { exch: exch, kind: 'equityIntraday' };
    }
    if (s === 'OPTIONS' || s === 'INDEX_OPTIONS' || (s === 'INDEX' && isOption)) {
      return { exch: exch, kind: 'options' };
    }
    return { exch: exch, kind: 'futures' };
  }

  /* Compute statutory + brokerage charges for ONE leg ('B' or 'S').
   * opts: { tradeDate, exchange, isOption, isExercise, intrinsicValue, brokerageFlat, brokeragePct, deliveryFree, gstPct, sebiPct, exchangePct, sttPct, cttPct, stampPct }
   */
  function computeLegCharges(turnover, side, productOrSegment, opts) {
    opts = opts || {};
    var t = Math.max(0, Number(turnover) || 0);
    var leg = String(side || 'B').toUpperCase() === 'S' ? 'S' : 'B';
    var sched = getSchedule(opts.tradeDate);
    var norm = normalizeSegmentKey(productOrSegment, opts.exchange, Boolean(opts.isOption));

    var broFlat = opts.brokerageFlat !== undefined ? Number(opts.brokerageFlat) : sched.brokerageFlat;
    var broPct = opts.brokeragePct !== undefined ? Number(opts.brokeragePct) / 100 : sched.brokeragePct;
    var deliveryFree = opts.deliveryFree !== undefined ? Boolean(opts.deliveryFree) : true;

    var brokerage = 0;
    if (t > 0) {
      if (norm.kind === 'equityDelivery' && deliveryFree) {
        brokerage = 0;
      } else if (norm.kind === 'options' || norm.kind === 'mcxOptions' || norm.kind === 'futures' || norm.kind === 'mcxFutures') {
        brokerage = broFlat;
      } else {
        brokerage = Math.min(broFlat, t * broPct);
      }
    }

    var stt = 0;
    var ctt = 0;
    var isExercise = Boolean(opts.isExercise);
    var intrinsicTurnover = Math.max(0, Number(opts.intrinsicValue) || 0);

    if (norm.kind === 'equityDelivery') {
      var delRate = opts.sttPct !== undefined ? Number(opts.sttPct) / 100 : (leg === 'B' ? sched.stt.equityDeliveryBuy : sched.stt.equityDeliverySell);
      stt = t * delRate;
    } else if (norm.kind === 'equityIntraday') {
      if (leg === 'S') {
        var intRate = opts.sttPct !== undefined ? Number(opts.sttPct) / 100 : sched.stt.equityIntradaySell;
        stt = t * intRate;
      }
    } else if (norm.kind === 'futures') {
      if (leg === 'S') {
        var futRate = opts.sttPct !== undefined ? Number(opts.sttPct) / 100 : sched.stt.futuresSell;
        stt = t * futRate;
      }
    } else if (norm.kind === 'options') {
      if (isExercise) {
        var exRate = opts.sttExPct !== undefined ? Number(opts.sttExPct) / 100 : sched.stt.optionsExercise;
        stt = (intrinsicTurnover > 0 ? intrinsicTurnover : t) * exRate;
      } else if (leg === 'S') {
        var optRate = opts.sttPct !== undefined ? Number(opts.sttPct) / 100 : sched.stt.optionsSell;
        stt = t * optRate;
      }
    } else if (norm.kind === 'mcxFutures') {
      if (leg === 'S' && !opts.isAgri) {
        var cttFutRate = opts.cttPct !== undefined ? Number(opts.cttPct) / 100 : sched.ctt.mcxFuturesSell;
        ctt = t * cttFutRate;
      }
    } else if (norm.kind === 'mcxOptions') {
      if (isExercise && !opts.isAgri) {
        var cttExRate = opts.cttExPct !== undefined ? Number(opts.cttExPct) / 100 : sched.ctt.mcxOptionsExercise;
        ctt = (intrinsicTurnover > 0 ? intrinsicTurnover : t) * cttExRate;
      } else if (leg === 'S' && !opts.isAgri) {
        var cttOptRate = opts.cttPct !== undefined ? Number(opts.cttPct) / 100 : sched.ctt.mcxOptionsSell;
        ctt = t * cttOptRate;
      }
    }

    var exTable = sched.exchange[norm.exch] || sched.exchange.NSE;
    var defaultExRate = norm.kind === 'mcxOptions'
      ? exTable.options
      : norm.kind === 'mcxFutures'
        ? exTable.futures
        : exTable[norm.kind];
    var exRateApplied = opts.exchangePct !== undefined ? Number(opts.exchangePct) / 100 : (defaultExRate || 0);
    var exchangeTxn = t * exRateApplied;

    var sebiRate = opts.sebiPct !== undefined ? Number(opts.sebiPct) / 100 : sched.sebi;
    var sebi = t * sebiRate;

    var stamp = 0;
    if (leg === 'B' && !isExercise) {
      var stRate = opts.stampPct !== undefined ? Number(opts.stampPct) / 100 : (sched.stampBuy[norm.kind] || 0);
      stamp = t * stRate;
    }

    var gstRate = opts.gstPct !== undefined ? Number(opts.gstPct) / 100 : sched.gst;
    var gst = (brokerage + exchangeTxn + sebi) * gstRate;
    var total = brokerage + stt + ctt + exchangeTxn + sebi + stamp + gst;

    return {
      brokerage: round2(brokerage),
      stt: round2(stt),
      ctt: round2(ctt),
      sttOrCtt: round2(stt + ctt),
      exchange: round2(exchangeTxn),
      sebi: round2(sebi),
      stamp: round2(stamp),
      gst: round2(gst),
      total: round2(total),
      effectiveFrom: sched.effectiveFrom,
      scheduleLabel: sched.label,
      asOfDate: AS_OF_DATE,
      exchangeCode: norm.exch,
      segmentKind: norm.kind,
    };
  }

  /* Compute round-trip charges (buy leg + sell leg).
   * Note: for short positions, caller passes sellTurnover (entry) and buyTurnover (exit) —
   * STT/CTT always applies to the SELL leg, Stamp Duty always applies to the BUY leg.
   */
  function computeRoundTripCharges(segment, buyTurnover, sellTurnover, isOption, opts) {
    opts = opts || {};
    var buyOpts = Object.assign({}, opts, { isOption: Boolean(isOption), isExercise: false });
    var sellOpts = Object.assign({}, opts, { isOption: Boolean(isOption) });
    var b = computeLegCharges(buyTurnover, 'B', segment, buyOpts);
    var s = computeLegCharges(sellTurnover, 'S', segment, sellOpts);
    return {
      brokerage: round2(b.brokerage + s.brokerage),
      stt: round2(b.stt + s.stt),
      ctt: round2(b.ctt + s.ctt),
      sttOrCtt: round2(b.sttOrCtt + s.sttOrCtt),
      exchangeTxn: round2(b.exchange + s.exchange),
      sebi: round2(b.sebi + s.sebi),
      stampDuty: round2(b.stamp + s.stamp),
      gst: round2(b.gst + s.gst),
      total: round2(b.total + s.total),
      buyLeg: b,
      sellLeg: s,
      effectiveFrom: b.effectiveFrom,
      scheduleLabel: b.scheduleLabel,
      asOfDate: AS_OF_DATE,
      exchangeCode: b.exchangeCode,
      sources: SOURCES,
    };
  }

  var API = {
    AS_OF_DATE: AS_OF_DATE,
    SOURCES: SOURCES,
    SCHEDULES: SCHEDULES,
    getSchedule: getSchedule,
    toIsoDate: toIsoDate,
    computeLegCharges: computeLegCharges,
    computeRoundTripCharges: computeRoundTripCharges,
  };

  if (root) {
    root.TD_CHARGE_RATES = API;
  }
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = API;
  }
})(typeof globalThis !== 'undefined' ? globalThis : typeof window !== 'undefined' ? window : this);
