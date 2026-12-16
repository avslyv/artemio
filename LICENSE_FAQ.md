# Artёmio licensing FAQ

Artem Vasilyev licenses the [original Artёmio materials](COPYRIGHT.md) under the [GNU Affero General Public License, version 3 only](LICENSE). The licence text governs. See [third-party notices](THIRD_PARTY_NOTICES.md) for exceptions.

### Why does the GNU file mention later versions?

The [official GNU text](https://www.gnu.org/licenses/agpl-3.0.txt) includes an example of how to apply the licence to a new program. Artёmio and its [microphone extension](src/renderer/browser-extension/NOTICE.txt) select [AGPL-3.0-only](https://spdx.org/licenses/AGPL-3.0-only.html). The example does not extend that choice to later versions.

### Can I use it at work, sell copies, support a customer or fork it?

Yes, under the applicable AGPL terms. You can run, study, copy, modify and fork the covered code, charge for copies and sell services. There is no project fee merely for commercial use and no duty to send improvements upstream. Brand rights and fees for external services are separate.

### What changes when I distribute copies?

Under sections 4–6, give recipients the licence and preserve appropriate copyright, licence, other required notices and warranty disclaimers. On modified versions prominently state that you changed the work and give relevant dates. License the covered work as a whole under the AGPL, provide appropriate legal notices in interactive interfaces when section 5(d) requires them, and impose no further restrictions on recipients' AGPL rights. Recipients receive rights directly under section 10. Selling a copy does not let you forbid onward distribution.

For binaries, choose a valid section 6 route. For ordinary downloads use section 6(d). Offer equivalent access to the exact machine-readable **Corresponding Source** in the same way through the same designated place at no further charge. If hosted elsewhere, give clear directions next to the object code and ensure continued access. Include the preferred form for modification, necessary interface definitions, covered linked components, build, install and control scripts, patches and required generation inputs. Apply section 1 exclusions narrowly. A moving main branch, lockfiles alone or unpacked minified JavaScript is insufficient. Offline media and written offers require separate section 6 analysis.

### Do local use and network use have the same requirements?

Private local modification without conveyance or remote users does not by itself require publication. Under section 13, if you modify the program and the modified version supports remote network interaction, prominently offer **every user interacting with that version remotely** no-charge network access to its Corresponding Source by customary copying means. This applies even without distributing a binary. Include required incorporated GPLv3 source. Provide a visible source link in the service or client and an accessible equivalent for API users, matching the running version. Consider internal users too.

A desktop client contacting a third-party API, downloading weights or checking for updates does not by itself establish that someone is remotely interacting with a modified Artёmio service. Examine who runs what, the interaction and what is conveyed. Ordinary user documents, credentials, recordings and unrelated services are not automatically Corresponding Source. Do not publish private data.

### Does every dependency become AGPL?

No. Separate, independent works in an aggregate keep their terms. For linked or tightly coupled components assess whether the combined work can be distributed with all required rights and source. A process boundary or dynamic import alone does not settle that question. Section 13 specifically permits combinations with GPLv3 while preserving each part's governing terms. If obligations cannot be met together, section 12 prevents conveyance. See [Third-party notices](THIRD_PARTY_NOTICES.md).

### What should accompany a build or update?

For each platform and the browser extension, provide the applicable licence, copyright and component notices and the Corresponding Source for the distributed version. See the [build and update guide](docs/releases.md) and [third-party notices](THIRD_PARTY_NOTICES.md).

If you supply a covered work in or for a User Product under section 6, check whether you also need to supply Installation Information so recipients can install and run modified versions. The [AGPL](LICENSE) defines the qualifying transactions and exceptions.

### When would I need a separate commercial licence?

You can charge for copies or services under the AGPL. If you need different terms, for example to distribute a closed-source derivative, contact [Artem Vasilyev](mailto:avslyv.io@gmail.com) to negotiate a separate agreement. It covers only the rights and components specified in that agreement. Third-party terms still apply. Recipients of earlier AGPL releases keep their rights under the AGPL, subject to its conditions and section 8.

### Do I need to sign anything to report an issue or work on a fork?

No contributor agreement is required to [report an issue](CONTRIBUTING.md) or exercise your AGPL rights. Artёmio currently accepts bug reports and feature requests. External patches are not being accepted.
