# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

Network Operations Center staff working across viewer, operator, and administrator roles. Operators and administrators use Diagnostics during active troubleshooting; viewers monitor without running network actions.

## Product Purpose

NOC Portal is the monitoring front door for one organization with many branches and devices. It centralizes fleet health, alerts, inventory, operational configuration, and targeted troubleshooting so an operator can understand and act on network state from one authenticated workspace.

## Positioning

Every operational capability is declared through one shared feature registry that drives navigation, permissions, settings, and server integration, keeping the portal coherent as monitoring tools are added.

## Operating Context

The portal is intended for long-lived NOC sessions, including eight-hour operator shifts and time-sensitive troubleshooting. Diagnostics are one-off checks: four ICMP attempts to a host or a TCP connection attempt to one port on a host. Results are not saved as history.

## Capabilities and Constraints

- One portal serves one organization across many branches and devices; multi-tenancy is out of scope.
- Microsoft Entra ID and break-glass local authentication map users to viewer, operator, and administrator roles.
- Diagnostics are available only to operators and administrators and execute on the API server, never in the browser.
- The browser holds no service credentials or authentication tokens.
- Monitoring data and diagnostic results must never be invented; unavailable state is shown explicitly.

## Brand Commitments

The established product name is NOC Portal. Its voice is calm, concise, operational, and truthful, with language written for an operator working under pressure.

## Evidence on Hand

The repository contains the working authenticated application shell, feature registry, settings system, branch inventory, role model, and documented architecture. It does not contain production monitoring data, customer claims, benchmarks, or diagnostic history.

## Product Principles

- Optimize for fast, confident operational decisions.
- Make system state and failure modes explicit.
- Keep permissions authoritative on the server.
- Add capabilities through the shared feature system.
- Prefer compact, accessible workflows that remain useful through a full shift.

## Accessibility & Inclusion

Status never relies on color alone, every form control has an explicit label and described errors, both light and dark themes are first-class, and reduced-motion preferences are respected.
