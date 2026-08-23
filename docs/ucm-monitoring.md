# UCM monitoring

Grandstream UCM monitoring is read-only SNMP. The portal does not log in to the
UCM HTTPS API to render fleet or extension state.

## Configuration

Each UCM inventory record owns its SNMP host, port, version, and encrypted
credentials. SNMPv1/v2c records store a community string. SNMPv3 records store
the security name, level, authentication protocol/key, and privacy protocol/key.
Secrets never appear in browser responses.

Records created by older portal versions are read compatibly: the hostname is
derived from the former HTTPS endpoint, but the former API password is never
treated as an SNMP community string. Edit such a UCM once to add its SNMP
credentials.

The UCM must run firmware that exposes the expanded Grandstream enterprise MIB.
The OIDs used here were documented in the official UCM6300/UCM6300A firmware
1.0.29.19 release notes:
<https://firmware.grandstream.com/Release_Note_UCM63xx_1.0.29.19.pdf>

## Collected data

The `ucm` collector reads:

- cumulative total, internal, outbound, inbound, answered, failed, busy, and
  unanswered call counts;
- current concurrent calls;
- product, hardware, firmware, serial number, uptime, disk, memory, CPU, and
  Asterisk status;
- hostname plus LAN and WAN state and addressing;
- trunk name, type, port, status, host, and username;
- the UCM IP-attack table.

The independent `ucm-extensions` collector reads extension number, port, type,
status, registration inference, and voicemail counts. It can run every second
without repeating the larger system and trunk walk.

## SNMP limitations

The Grandstream MIB does not expose the configured extension full name or the
registered endpoint IP/model fields previously returned by `listAccount` over
HTTPS. The UI shows only what SNMP reports; it does not invent those values.

## Future HTTPS control

Monitoring and control are separate seams. A future `ucm-control` module can own
Grandstream HTTPS credentials and commands that change UCM settings. It should
reuse the UCM inventory identity, but it must not be required by `ucm` or
`ucm-extensions`. This makes control opt-in and prevents an HTTPS permission or
session failure from taking down read-only monitoring.
