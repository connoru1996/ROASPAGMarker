# Security Specification — SPaG & Literacy Feedback Hub (Firestore)

## 1. Data Invariants
1. **Strict Owner Isolation (PII Protection)**: Every document under `/teachers/{userId}`, `/teachers/{userId}/classGroups/{groupId}`, and `/teachers/{userId}/roster/{recordId}` belongs strictly to `userId == request.auth.uid`. No teacher can read, list, create, update, or delete another teacher's profile, class groups, or student records.
2. **Master Gate Parent Integrity**: No `ClassGroup` or `RosterRecord` can exist without an owning parent `/teachers/{userId}` document belonging to `request.auth.uid`.
3. **Immutable Ownership & Timestamps**: `ownerId`, `id`, and `createdAt` can never be mutated after creation; `createdAt` and `updatedAt` must always equal `request.time`.
4. **Strict Schema & Bounded Arrays**: All strings have explicit `.size()` bounds matching `firebase-blueprint.json`, IDs match `^[a-zA-Z0-9_\-]+$`, Key Stage and status values are restricted to allowlisted enums, and lists (`markingPolicy <= 20`, `commentBank <= 60`, `students <= 60`, `items <= 100`) are strictly bounded with element type checks.
5. **Verified Identity**: All read/write operations require a signed-in, verified identity (`email_verified == true` or verified Microsoft OAuth provider `microsoft.com`).

## 2. The "Dirty Dozen" Adversarial Payloads (All Must Fail with PERMISSION_DENIED)
1. **Unauthenticated Read/Write**: Read or write `/teachers/teacherA` with `auth == null`.
2. **Cross-Teacher Profile PII Read**: Authenticated as `teacherB`, `get(/teachers/teacherA)` attempting to read `teacherA`'s email.
3. **Cross-Teacher Roster List Scrape**: Authenticated as `teacherB`, `list(/teachers/teacherA/roster)` attempting to read `teacherA`'s students.
4. **Identity Spoofing on Create**: Authenticated as `teacherA`, create `/teachers/teacherA/classGroups/grp1` with `ownerId: "teacherB"`.
5. **Shadow Field Injection on Create**: Create `/teachers/teacherA` including an undeclared ghost field `isAdmin: true`.
6. **Shadow Field Injection on Update**: Update `/teachers/teacherA` adding ghost field `role: "superadmin"`.
7. **Immutable Field Tampering**: Update `/teachers/teacherA/roster/rec1` changing `createdAt` or `ownerId`.
8. **Timestamp Forgery**: Create `/teachers/teacherA/classGroups/grp1` supplying a client-forged past `createdAt` instead of `request.time`.
9. **Path Variable ID Poisoning**: Create `/teachers/teacherA/classGroups/invalid$id!with/junk` with non-alphanumeric ID characters or >128 chars.
10. **Array Exhaustion (Denial of Wallet)**: Create `/teachers/teacherA/classGroups/grp1` with `students` array containing 61+ items or non-map element `[123]`.
11. **Value Poisoning on Allowed Key**: Update `/teachers/teacherA/roster/rec1` changing `status` to `"HACKED"` or `studentName` to a boolean `true`.
12. **Orphaned Subcollection Write**: Create `/teachers/teacherA/roster/rec1` when parent `/teachers/teacherA` does not exist in the database or current batch.
