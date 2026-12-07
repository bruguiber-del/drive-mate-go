import { describe, it, expect } from "vitest";
import {
  calculatePrice,
  TOTAL_COST_PER_KM,
  COMMISSION,
  PET_SURCHARGE,
  CHILD_SEAT_SURCHARGE,
  STRIPE_FEE_PER_PASSENGER,
  MIN_PASSENGER_PRICE,
  RESERVATION_DEPOSIT_CENTS,
  reservationDepositCents,
} from "./priceCalculator";

describe("calculatePrice", () => {
  it("applies the documented cost-sharing formula (split among driver + passengers)", () => {
    const r = calculatePrice({ distanceKm: 75, passengerCount: 2 });
    expect(r.totalCost).toBe(16.95);
    // factor = 2 pasajeros + 1 conductor = 3
    expect(r.basePrice).toBe(5.65);
    expect(r.driverGrossIncome).toBe(11.3);
    expect(r.driverCommissionShare).toBe(0.34);
    expect(r.totalCommission).toBe(1.36);
    expect(r.trafficMultiplier).toBe(1);
    // Coste de Stripe: 0.6€ × 2 pasajeros = 1.2€, repartidos a partes
    // iguales entre 2 pasajeros + conductor = 0.4€ cada uno — el conductor
    // paga esos 0.4€ UNA vez en total (0.2€ por cada uno de los 2
    // pasajeros, no 0.4€ por cada uno de ellos).
    expect(r.stripeFeeShare).toBe(0.4);
    expect(r.driverStripeFeeShare).toBe(0.2);
    expect(r.totalStripeFee).toBe(1.2);
    expect(r.passengerPrice).toBe(6.39);
    expect(r.driverIncome).toBe(5.11);
    expect(r.driverTotalIncome).toBe(10.22);
  });

  it("splits the pair's commission half and half — neither side pays the full 12% alone", () => {
    const r = calculatePrice({ distanceKm: 40, passengerCount: 3 });
    // Misma cifra a cada lado: ni el conductor ni el pasajero pagan el 12%
    // completo, cada uno paga la mitad (6 puntos) — ya no hay ningún suelo
    // mezclado con la comisión, así que esto es siempre el 12% exacto sobre
    // tripShare (el suelo real de Stripe vive aparte, ver STRIPE_FEE_PER_PASSENGER).
    expect(r.driverCommissionShare).toBeCloseTo(r.commissionAmount, 2);
    // Precisión a 1 decimal: cada mitad se redondea aparte a céntimos.
    expect(r.commissionAmount + r.driverCommissionShare).toBeCloseTo(r.tripShare * COMMISSION, 1);
    expect(r.driverTotalIncome).toBeCloseTo(r.driverIncome * 3, 1);
  });

  it("splits the real Stripe cost equally among everyone in the car — never duplicated per passenger", () => {
    const one = calculatePrice({ distanceKm: 75, passengerCount: 1 });
    // Con un solo pasajero sigue siendo 50/50, como siempre.
    expect(one.stripeFeeShare).toBeCloseTo(STRIPE_FEE_PER_PASSENGER / 2, 2);
    expect(one.driverStripeFeeShare).toBeCloseTo(STRIPE_FEE_PER_PASSENGER / 2, 2);

    const two = calculatePrice({ distanceKm: 75, passengerCount: 2 });
    // Con 2 pasajeros, el conductor paga en TOTAL lo mismo que cada
    // pasajero — no el doble por llevar a dos.
    expect(two.driverStripeFeeShare * 2).toBeCloseTo(two.stripeFeeShare, 2);
    expect(two.totalStripeFee).toBe(STRIPE_FEE_PER_PASSENGER * 2);
  });

  it("does not make the driver pay commission on another passenger's own detour or extras", () => {
    const plain = calculatePrice({ distanceKm: 30, passengerCount: 2, costPerKm: 0.2 });
    const withDetourAndExtras = calculatePrice({
      distanceKm: 30,
      passengerCount: 2,
      detourKm: 4,
      hasPet: true,
      costPerKm: 0.2,
    });
    // El desvío y los extras son 100% de ese pasajero — no mueven la parte
    // de comisión del conductor, que solo depende del tramo compartido.
    expect(withDetourAndExtras.driverCommissionShare).toBeCloseTo(plain.driverCommissionShare, 2);
  });

  it("charges commission and the Stripe share on top of the base price — half of each from each side", () => {
    const r = calculatePrice({ distanceKm: 10, passengerCount: 1 });
    expect(r.commissionAmount).toBeCloseTo((r.tripShare * COMMISSION) / 2, 2);
    expect(r.passengerPrice).toBeCloseTo(r.basePrice + r.commissionAmount + r.stripeFeeShare, 2);
    expect(r.driverIncome).toBeCloseTo(r.basePrice - r.driverCommissionShare - r.driverStripeFeeShare, 2);
  });

  it("divides the cost among the driver and all passengers (more passengers, lower price each)", () => {
    const one = calculatePrice({ distanceKm: 50, passengerCount: 1 });
    const two = calculatePrice({ distanceKm: 50, passengerCount: 2 });
    const four = calculatePrice({ distanceKm: 50, passengerCount: 4 });
    expect(two.passengerPrice).toBeLessThan(one.passengerPrice);
    expect(four.passengerPrice).toBeLessThan(two.passengerPrice);
    expect(one.totalCost).toBe(50 * TOTAL_COST_PER_KM);
    // factor = passengerCount + 1 (el conductor cuenta como uno más)
    expect(one.basePrice).toBeCloseTo((50 * TOTAL_COST_PER_KM) / 2, 2);
    expect(four.basePrice).toBeCloseTo((50 * TOTAL_COST_PER_KM) / 5, 2);
  });

  it("honours the optional costPerKm of the active vehicle", () => {
    const generic = calculatePrice({ distanceKm: 20, passengerCount: 1 });
    const cheap = calculatePrice({ distanceKm: 20, passengerCount: 1, costPerKm: 0.14 });
    expect(cheap.totalCost).toBe(2.8);
    expect(cheap.passengerPrice).toBeLessThan(generic.passengerPrice);
  });

  it("adds a detour surcharge based on the same cost per km", () => {
    const base = calculatePrice({ distanceKm: 30, passengerCount: 2, costPerKm: 0.2 });
    const detoured = calculatePrice({
      distanceKm: 30,
      passengerCount: 2,
      detourKm: 5,
      costPerKm: 0.2,
    });
    expect(detoured.detourSurcharge).toBe(1);
    expect(detoured.basePrice).toBeCloseTo(base.basePrice + 1, 2);
  });

  it("breaks basePrice down into tripShare + detourCharge + extrasSurcharge, for a receipt", () => {
    const r = calculatePrice({
      distanceKm: 20,
      passengerCount: 1,
      detourKm: 2,
      traffic: "rush",
      costPerKm: 0.26,
      hasPet: true,
    });
    expect(r.tripShare + r.detourCharge + r.extrasSurcharge).toBeCloseTo(r.basePrice, 2);
    // El desvío con tráfico SÍ lleva el multiplicador aplicado, a diferencia
    // del detourSurcharge crudo.
    expect(r.detourCharge).toBeCloseTo(r.detourSurcharge * r.trafficMultiplier, 2);
  });

  it("never bases the price on a cost per km above the legal reference (Orden HFP/792/2023, 0,26€/km)", () => {
    const overLimit = calculatePrice({ distanceKm: 20, passengerCount: 1, costPerKm: 0.5 });
    const atLimit = calculatePrice({ distanceKm: 20, passengerCount: 1, costPerKm: 0.26 });
    expect(overLimit.totalCost).toBe(atLimit.totalCost);
    expect(overLimit.totalCost).toBe(5.2);
  });

  it("a lone passenger pays half the real cost, not the full rate — the driver counts as one more", () => {
    const r = calculatePrice({ distanceKm: 10, passengerCount: 1, costPerKm: 0.26 });
    expect(r.totalCost).toBe(2.6);
    // factor = 1 pasajero + 1 conductor = 2
    expect(r.basePrice).toBe(1.3);
    expect(r.driverGrossIncome).toBe(1.3);
    // Con un solo pasajero, el coste de Stripe sale 50/50 — igual que antes.
    expect(r.stripeFeeShare).toBeCloseTo(STRIPE_FEE_PER_PASSENGER / 2, 2);
    expect(r.driverStripeFeeShare).toBeCloseTo(STRIPE_FEE_PER_PASSENGER / 2, 2);
    expect(r.driverIncome).toBeCloseTo(r.basePrice - r.driverCommissionShare - r.driverStripeFeeShare, 2);
  });

  it("never prices a passenger below Stripe's own minimum chargeable amount", () => {
    // Trayecto brevísimo: ni el tramo compartido, ni la comisión, ni la
    // parte de Stripe por sí solos llegarían a MIN_PASSENGER_PRICE sin el
    // suelo absoluto.
    const tiny = calculatePrice({ distanceKm: 1, passengerCount: 1, costPerKm: 0.1 });
    expect(tiny.passengerPrice).toBeGreaterThanOrEqual(MIN_PASSENGER_PRICE);
    // El suelo se mantiene consistente con el desglose: precio = base +
    // comisión + parte de Stripe.
    expect(tiny.passengerPrice).toBeCloseTo(tiny.basePrice + tiny.commissionAmount + tiny.stripeFeeShare, 2);
  });

  it("applies traffic multipliers", () => {
    const normal = calculatePrice({ distanceKm: 40, passengerCount: 2 });
    const rush = calculatePrice({ distanceKm: 40, passengerCount: 2, traffic: "rush" });
    expect(rush.trafficMultiplier).toBe(1.3);
    expect(rush.basePrice).toBeCloseTo(normal.basePrice * 1.3, 1);
  });

  it("adds real surcharges for pet and child seat — not just informational text", () => {
    const base = calculatePrice({ distanceKm: 20, passengerCount: 1 });
    const withExtras = calculatePrice({
      distanceKm: 20,
      passengerCount: 1,
      hasPet: true,
      hasChildSeat: true,
    });
    expect(withExtras.extrasSurcharge).toBe(PET_SURCHARGE + CHILD_SEAT_SURCHARGE);
    expect(withExtras.basePrice).toBeCloseTo(base.basePrice + withExtras.extrasSurcharge, 2);
    expect(withExtras.passengerPrice).toBeCloseTo(
      withExtras.basePrice + withExtras.commissionAmount + withExtras.stripeFeeShare,
      2,
    );
    // Los extras no llevan comisión — son coste real sin margen, igual que
    // el desvío — así que la comisión sale igual con o sin ellos.
    expect(withExtras.commissionAmount).toBeCloseTo(base.commissionAmount, 2);
  });

  it("charges nothing extra when no extra is requested", () => {
    const r = calculatePrice({ distanceKm: 20, passengerCount: 1, hasPet: false, hasChildSeat: false });
    expect(r.extrasSurcharge).toBe(0);
  });

  it("door-to-door itself adds no fixed surcharge — only the real detour km it causes", () => {
    const withoutDoorToDoor = calculatePrice({ distanceKm: 20, passengerCount: 1, detourKm: 1.5, costPerKm: 0.2 });
    // No hay parámetro "isDoorToDoor": su único coste es el detourKm real,
    // que ya se cobra igual venga o no de una recogida puerta a puerta.
    expect(withoutDoorToDoor.extrasSurcharge).toBe(0);
    expect(withoutDoorToDoor.detourSurcharge).toBe(0.3);
  });
});

describe("reservationDepositCents", () => {
  it("caps the deposit at the fixed amount for a normal-priced trip", () => {
    expect(reservationDepositCents(2000)).toBe(RESERVATION_DEPOSIT_CENTS);
  });

  it("never charges more than the trip itself costs on a short, cheap trip", () => {
    expect(reservationDepositCents(300)).toBe(300);
  });

  it("matches the fixed amount exactly at the boundary", () => {
    expect(reservationDepositCents(RESERVATION_DEPOSIT_CENTS)).toBe(RESERVATION_DEPOSIT_CENTS);
  });

  it("never goes negative for a zero or negative estimate", () => {
    expect(reservationDepositCents(0)).toBe(0);
    expect(reservationDepositCents(-50)).toBe(0);
  });
});
