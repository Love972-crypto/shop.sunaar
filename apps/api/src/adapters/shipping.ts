import type { Address, Order, ShipmentEvent } from "../domain.js";
import type { AppConfig } from "../config.js";
import { DomainError } from "../domain.js";

export type ServiceabilityResult = {
  serviceable: boolean;
  postalCode: string;
  codAvailable: boolean;
  estimatedDays: number;
  couriers: Array<{ name: string; ratePaise: number; estimatedDays: number }>;
};

export type CreatedShipment = {
  providerShipmentId: string;
  awb: string;
  courier: string;
  labelUrl: string;
};

export type ShipmentCreateContext = {
  claimId: string;
  idempotencyKey: string;
};

export interface ShippingProvider {
  readonly name: "shiprocket";
  serviceability(input: {
    pickupPostalCode: string;
    deliveryPostalCode: string;
    cod: boolean;
    weightKg: number;
  }): Promise<ServiceabilityResult>;
  createShipment(order: Order, context: ShipmentCreateContext): Promise<CreatedShipment>;
  schedulePickup(providerShipmentId: string): Promise<{ scheduled: true; pickupDate: string }>;
  track(awb: string): Promise<ShipmentEvent[]>;
  createReverseShipment(order: Order, context: ShipmentCreateContext): Promise<CreatedShipment>;
}

export class MockShiprocketProvider implements ShippingProvider {
  readonly name = "shiprocket" as const;
  private sequence = 0;
  private readonly creationsByKey = new Map<
    string,
    { orderId: string; reverse: boolean; shipment: CreatedShipment }
  >();

  async serviceability(input: {
    pickupPostalCode: string;
    deliveryPostalCode: string;
    cod: boolean;
    weightKg: number;
  }): Promise<ServiceabilityResult> {
    const serviceable = /^[1-9]\d{5}$/u.test(input.deliveryPostalCode) && !input.deliveryPostalCode.endsWith("000");
    return {
      serviceable,
      postalCode: input.deliveryPostalCode,
      codAvailable: serviceable,
      estimatedDays: serviceable ? 4 : 0,
      couriers: serviceable
        ? [
            { name: "Sunaar Priority", ratePaise: 14_900, estimatedDays: 3 },
            { name: "Sunaar Standard", ratePaise: 9_900, estimatedDays: 5 },
          ]
        : [],
    };
  }

  private create(order: Order, context: ShipmentCreateContext, reverse: boolean): CreatedShipment {
    const existing = this.creationsByKey.get(context.idempotencyKey);
    if (existing) {
      if (existing.orderId !== order.id || existing.reverse !== reverse) {
        throw new DomainError(
          409,
          "SHIPMENT_IDEMPOTENCY_CONFLICT",
          "Shipment provider key was reused for a different shipment",
        );
      }
      return { ...existing.shipment };
    }
    this.sequence += 1;
    const suffix = this.sequence.toString().padStart(8, "0");
    const shipment: CreatedShipment = reverse
      ? {
          providerShipmentId: `sr_reverse_${suffix}`,
          awb: `SRREV${suffix}`,
          courier: "Sunaar Reverse",
          labelUrl: `https://mock.shiprocket.local/reverse/${order.publicId}.pdf`,
        }
      : {
          providerShipmentId: `sr_ship_${suffix}`,
          awb: `SRLUM${suffix}`,
          courier: "Sunaar Priority",
          labelUrl: `https://mock.shiprocket.local/labels/${order.publicId}.pdf`,
        };
    this.creationsByKey.set(context.idempotencyKey, {
      orderId: order.id,
      reverse,
      shipment,
    });
    return { ...shipment };
  }

  async createShipment(order: Order, context: ShipmentCreateContext): Promise<CreatedShipment> {
    return this.create(order, context, false);
  }

  async schedulePickup(providerShipmentId: string): Promise<{ scheduled: true; pickupDate: string }> {
    void providerShipmentId;
    return { scheduled: true, pickupDate: "2026-08-04" };
  }

  async track(awb: string): Promise<ShipmentEvent[]> {
    return [
      {
        id: `event_${awb}_1`,
        status: "in_transit",
        location: "Delhi NCR Hub",
        message: "Shipment is moving to the destination hub",
        occurredAt: "2026-08-04T10:00:00.000Z",
      },
    ];
  }

  async createReverseShipment(
    order: Order,
    context: ShipmentCreateContext,
  ): Promise<CreatedShipment> {
    return this.create(order, context, true);
  }
}

class DisabledShiprocketProvider implements ShippingProvider {
  readonly name = "shiprocket" as const;

  private disabled(operation: string): never {
    throw new DomainError(
      503,
      "SHIPPING_PROVIDER_DISABLED",
      "Live Shiprocket operations are disabled until the provider integration is configured and enabled",
      { provider: "shiprocket", operation },
    );
  }

  async serviceability(_input: {
    pickupPostalCode: string;
    deliveryPostalCode: string;
    cod: boolean;
    weightKg: number;
  }): Promise<ServiceabilityResult> {
    void _input;
    return this.disabled("serviceability");
  }
  async createShipment(_order: Order, _context: ShipmentCreateContext): Promise<CreatedShipment> {
    void _order;
    void _context;
    return this.disabled("create_outbound_shipment");
  }
  async schedulePickup(_providerShipmentId: string): Promise<{ scheduled: true; pickupDate: string }> {
    void _providerShipmentId;
    return this.disabled("schedule_pickup");
  }
  async track(_awb: string): Promise<ShipmentEvent[]> {
    void _awb;
    return this.disabled("track_shipment");
  }
  async createReverseShipment(
    _order: Order,
    _context: ShipmentCreateContext,
  ): Promise<CreatedShipment> {
    void _order;
    void _context;
    return this.disabled("create_reverse_shipment");
  }
}

export const createShippingProvider = (config: AppConfig): ShippingProvider =>
  config.shippingDriver === "mock"
    ? new MockShiprocketProvider()
    : new DisabledShiprocketProvider();

export const estimateParcelWeight = (order: Order): number =>
  Math.max(0.5, order.items.reduce((total, item) => total + item.quantity * 0.45, 0));

export const sanitizedAddressForProvider = (address: Address) => ({
  name: address.fullName,
  phone: address.phone,
  address: [address.line1, address.line2].filter(Boolean).join(", "),
  city: address.city,
  state: address.state,
  pincode: address.postalCode,
  country: address.country,
});
