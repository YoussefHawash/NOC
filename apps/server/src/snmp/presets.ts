import type { SnmpObjectInput } from '@noc/shared';

/**
 * A starter set an operator can add in one click. These are the objects every
 * SNMP agent implements (RFC 1213 / IF-MIB), so they work before anyone has
 * uploaded a vendor MIB.
 */
export const STARTER_OBJECTS: SnmpObjectInput[] = [
  {
    label: 'System uptime',
    oid: '1.3.6.1.2.1.1.3.0',
    mode: 'scalar',
    module: 'SNMPv2-MIB',
    name: 'sysUpTime',
    unit: 'timeticks',
    description: 'Time since the agent was last (re)started.',
  },
  {
    label: 'System name',
    oid: '1.3.6.1.2.1.1.5.0',
    mode: 'scalar',
    module: 'SNMPv2-MIB',
    name: 'sysName',
    unit: null,
    description: "The device's administratively assigned name.",
  },
  {
    label: 'Interface names',
    oid: '1.3.6.1.2.1.2.2.1.2',
    mode: 'walk',
    module: 'IF-MIB',
    name: 'ifDescr',
    unit: null,
    description: 'One row per interface.',
  },
  {
    label: 'Interface operational status',
    oid: '1.3.6.1.2.1.2.2.1.8',
    mode: 'walk',
    module: 'IF-MIB',
    name: 'ifOperStatus',
    unit: null,
    description: '1 = up, 2 = down, 3 = testing.',
  },
  {
    label: 'Interface inbound octets',
    oid: '1.3.6.1.2.1.2.2.1.10',
    mode: 'walk',
    module: 'IF-MIB',
    name: 'ifInOctets',
    unit: 'octets',
    description: 'Counter of octets received, per interface.',
  },
  {
    label: 'Interface outbound octets',
    oid: '1.3.6.1.2.1.2.2.1.16',
    mode: 'walk',
    module: 'IF-MIB',
    name: 'ifOutOctets',
    unit: 'octets',
    description: 'Counter of octets transmitted, per interface.',
  },
];
