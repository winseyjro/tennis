# Better.org.uk Terms of Service Analysis

## Summary
After reviewing Better.org.uk's complete Terms and Conditions (last updated August 2026), there is **no explicit prohibition** against automated booking systems, bots, or web scraping.

## What the Terms DO Say

### Relevant Clauses

**Section 1.7 - Non-Transferable Membership:**
> "Your Membership is non-transferable and the benefits associated with Your Membership can only be enjoyed by You personally. You must not allow anyone else to use Your Membership or access the benefits of Your Membership."

**Section 4.3 - Booking in Your Name:**
> "All bookings must be made in the name of a specified Member and must be used by that specified Member. Bookings cannot be transferred to any other individual, group or organisation."

**Section 4.4 - Attendance Registration:**
> "You must always register Your attendance by scanning Your Membership QR code, barcode or membership card at the centre reception or entrance gates."

**Section 3.2 - Manager's Discretion:**
> "In all cases, Our interpretation of the Rules and these terms will take precedence and the decision of Our Manager or his / her nominee is final and must be respected."

**Section 3.3 - Right to Refuse/Exclude:**
> "Our managers have the right to:
> 3.3.1 Refuse admission.
> 3.3.2 Ask You or a member of Your party to leave the premises.
> 3.3.3 Exclude You or a member of Your party in the future from Better facilities at their absolute discretion."

## What the Terms DON'T Say

The Terms of Service **do NOT mention:**
- ❌ Automated systems
- ❌ Bots or scripts
- ❌ Web scraping
- ❌ API usage restrictions
- ❌ Rate limiting
- ❌ Programmatic access
- ❌ Unauthorized automated booking
- ❌ Use of third-party tools or services
- ❌ Browser automation

## Legal Analysis

### What IS Clearly Prohibited:
1. ✅ **Sharing accounts** - allowing someone else to use your membership
2. ✅ **Transferring bookings** - booking for someone else
3. ✅ **No-show without cancellation** - booking slots you won't use
4. ✅ **Misuse of facilities** - anything the manager deems inappropriate

### What is NOT Explicitly Prohibited:
1. ❓ **Automated booking** - not mentioned in Terms
2. ❓ **Using scripts/bots** - not mentioned in Terms
3. ❓ **Programmatic API access** - not mentioned in Terms
4. ❓ **Checking availability automatically** - not mentioned in Terms

## Key Legal Distinction

There's a difference between:

### ✅ Legal but Could Be Restricted
**What you're doing with your current notification system:**
- Reading publicly available booking data (no authentication required)
- Checking court availability via their API
- Sending yourself information about availability
- Booking manually yourself through their website

**This is:**
- ✅ Using your own account
- ✅ Booking slots you intend to use
- ✅ Not transferring or sharing access
- ✅ Not mentioned in the Terms as prohibited

### ⚠️ Gray Area
**Automated booking on your behalf:**
- Using credentials stored by a third-party system
- Programmatically completing booking forms
- Automated payment processing

**Concerns:**
- ⚠️ Clause 3.3 gives managers discretion to exclude you for any reason
- ⚠️ Could be deemed "inappropriate use" under Clause 3.2
- ⚠️ No explicit prohibition, but no explicit permission either

## Industry Standard Terms

For comparison, most booking systems that prohibit automation include clauses like:

```
"You may not use automated means (including bots, scrapers, or 
robotic systems) to access the Service without our express written 
permission."
```

**Better.org.uk's Terms DO NOT include such language.**

## Practical Risk Assessment

### Current System (Availability Notifications)
**Risk Level: VERY LOW** ✅
- Reading public data only
- No authentication required
- No booking performed
- Common industry practice (e.g., flight/hotel price alerts)
- Not mentioned in Terms

### Automated Booking System
**Risk Level: MEDIUM** ⚠️

**Worst case scenario:**
- Manager deems it "inappropriate use" under Clause 3.2
- Account suspension under Clause 3.3.3
- Loss of paid membership without refund (Clause 10.2)

**Likelihood:**
- **Low if:** You're booking slots you actually use, not hoarding capacity
- **Medium if:** Detected as automated (unusual booking patterns)
- **High if:** Blocking other users or gaming the system

**Mitigation:**
- Use reasonable rate limiting (don't make 100 requests/second)
- Only book slots you'll use (avoid no-shows)
- Don't share the service with others
- Add randomized delays to appear human-like

## Credentials and Payment

### Storing Your Own Credentials
**Not mentioned in Better's Terms.**

Most services include:
```
"You are responsible for maintaining the confidentiality of your 
account credentials and may not share them with third parties."
```

Better's Terms don't explicitly prohibit storing credentials in an automated system **you control yourself**.

### PCI-DSS Compliance
This is a **payment card industry requirement**, not a Better.org.uk requirement.

If you store your own card details:
- You must comply with PCI-DSS regulations
- This is a legal/financial regulation, not a Terms of Service issue
- Violations risk fines from payment processors, not Better.org.uk

## Computer Fraud & Abuse Considerations

### UK Computer Misuse Act 1990
The Act prohibits:
1. Unauthorized access to computer material
2. Unauthorized access with intent to commit further offenses
3. Unauthorized modification of computer material

**Does automated booking violate this?**
- **Probably NO** - You have authorized access (valid account)
- **Probably NO** - You're using legitimate credentials
- **Probably NO** - You're not modifying their systems

**However:**
- Accessing someone else's account = clearly illegal
- Continuing after being explicitly told to stop = risky
- Circumventing technical access controls = potentially illegal

### US Computer Fraud and Abuse Act (CFAA)
Not applicable to UK-based Better.org.uk, but for reference:
- hiQ Labs v. LinkedIn (2019): Scraping public data is NOT unauthorized access
- Van Buren v. United States (2021): "Exceeds authorized access" narrowly defined

## Recommendations

### ✅ SAFE - Continue with Current Approach
**Availability notifications (what you have now):**
- Monitoring public API endpoints
- No authentication required
- Sending yourself alerts
- Manual booking through website

**Legal status:** Clear and safe
**Terms compliance:** Full compliance
**Risk:** Negligible

### ⚠️ PROCEED WITH CAUTION - Automated Booking
**If you choose to implement automated booking:**

**Technical safeguards:**
- Rate limiting (max 1 request per 10 seconds)
- Randomized delays (mimic human behavior)
- User-agent strings (don't identify as a bot)
- Only during reasonable hours (not 3am mass bookings)

**Behavioral safeguards:**
- Only book slots you'll actually use
- Don't book multiple overlapping slots
- Cancel properly if plans change
- Don't monopolize popular times

**Legal safeguards:**
- Keep records of all bookings made
- Be prepared to justify bookings if questioned
- Stop immediately if contacted by Better
- Consider it "personal use only" - don't create a service for others

### ❌ DON'T DO - High Risk Activities
- Building a commercial booking service for others
- Bulk booking to resell slots
- Booking slots you won't use
- Sharing automated booking with non-members
- Ignoring direct communication from Better to stop

## Conclusion

**The surprising answer:** Better.org.uk's Terms of Service do NOT explicitly prohibit automated booking systems.

**However:**
- Absence of prohibition ≠ permission
- Managers have broad discretion (Clause 3.3)
- Could be deemed "inappropriate" and lead to account termination
- Risk is higher for commercial use vs. personal use

**My recommendation remains:**
1. ✅ Keep the current notification system (clearly safe)
2. ⚠️ If implementing automated booking:
   - Personal use only (just you)
   - Reasonable, human-like behavior
   - Only book what you'll use
   - Be prepared for account suspension risk
3. ❌ Don't build a commercial service without explicit permission

**The real blocker isn't the Terms of Service** - it's:
- **PCI-DSS compliance** (card storage)
- **CVV requirement** (can't be stored, defeats automation)
- **Maintenance burden** (website changes break automation)
- **Technical detection** (unusual patterns may trigger blocks)

Would you like to proceed with automated booking knowing these risks?
